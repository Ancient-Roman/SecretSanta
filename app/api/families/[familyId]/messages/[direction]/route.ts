import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db, assignments, messages, memberships } from '@/lib/db';
import { requireMember, requireStatus, UnauthorizedError } from '@/lib/auth/guards';
import { sendEmail } from '@/lib/email/send';

const directionSchema = z.enum(['santa', 'recipient']);
const bodySchema = z.object({
  body: z.string().trim().min(1, 'Message is required').max(1000, 'Message must be 1000 characters or less'),
});

const EMAIL_THROTTLE_MS = 30 * 60 * 1000;   // 30 minutes
/** Rate limit for sending messages */
const RATE_LIMIT_COUNT = 20;
const RATE_LIMIT_MS = 60 * 60 * 1000;   // 1 hour

/** Mark a message as read */
export async function GET(
  _request: NextRequest,
  props: { params: Promise<{ familyId: string; direction: string }> }
) {
  const params = await props.params;
  const familyId = parseInt(params.familyId);

  const directionResult = directionSchema.safeParse(params.direction);
  if (!directionResult.success) {
    return NextResponse.json({ error: 'Invalid message direction' }, { status: 400 });
  }

  try {
    const { membership } = await requireMember(familyId);

    const assignment = await db.query.assignments.findFirst({
      where: directionResult.data === 'recipient'
        ? and(eq(assignments.familyId, familyId), eq(assignments.giverMembershipId, membership.id))
        : and(eq(assignments.familyId, familyId), eq(assignments.receiverMembershipId, membership.id)),
    });

    if (!assignment) {
      return NextResponse.json({ error: 'Message thread not found' }, { status: 404 });
    }

    const senderRoleToMarkRead = directionResult.data === 'recipient' ? 'receiver' : 'giver';

    await db
      .update(messages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(messages.assignmentId, assignment.id),
          eq(messages.senderRole, senderRoleToMarkRead),
          isNull(messages.readAt)
        )
      );

    const thread = await db.query.messages.findMany({
      where: eq(messages.assignmentId, assignment.id),
      orderBy: (messagesTable, { asc }) => [asc(messagesTable.createdAt)],
    });

    const response: {
      messages: typeof thread;
      recipientName?: string;
    } = { messages: thread };

    if (directionResult.data === 'recipient') {
      const receiver = await db.query.memberships.findFirst({
        where: eq(memberships.id, assignment.receiverMembershipId),
      });
      if (receiver) response.recipientName = receiver.displayName;
    }

    return NextResponse.json(response);
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error('Get anonymous messages error:', error);
    return NextResponse.json({ error: 'Failed to load messages' }, { status: 500 });
  }
}

/** Send a new anonymous message */
export async function POST(
  request: NextRequest,
  props: { params: Promise<{ familyId: string; direction: string }> }
) {
  const params = await props.params;
  const familyId = parseInt(params.familyId);

  const directionResult = directionSchema.safeParse(params.direction);
  if (!directionResult.success) {
    return NextResponse.json({ error: 'Invalid message direction' }, { status: 400 });
  }

  try {
    const { membership } = await requireMember(familyId);
    await requireStatus(familyId, 'locked', 'day_of');

    const assignment = await db.query.assignments.findFirst({
      where: directionResult.data === 'recipient'
        ? and(eq(assignments.familyId, familyId), eq(assignments.giverMembershipId, membership.id))
        : and(eq(assignments.familyId, familyId), eq(assignments.receiverMembershipId, membership.id)),
    });

    if (!assignment) {
      return NextResponse.json({ error: 'Message thread not found' }, { status: 404 });
    }

    const body = await request.json();
    const validation = bodySchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json({ error: validation.error.errors[0].message }, { status: 400 });
    }

    const senderRole = directionResult.data === 'recipient' ? 'giver' : 'receiver';
    const since = new Date(Date.now() - RATE_LIMIT_MS);
    const recentMessages = await db.query.messages.findMany({
      where: and(
        eq(messages.assignmentId, assignment.id),
        eq(messages.senderRole, senderRole),
        gte(messages.createdAt, since)
      ),
      orderBy: (messagesTable, { desc }) => [desc(messagesTable.createdAt)],
      limit: RATE_LIMIT_COUNT,
    });

    if (recentMessages.length >= RATE_LIMIT_COUNT) {
      return NextResponse.json({ error: 'Please wait before sending another message' }, { status: 429 });
    }

    const previousMessage = await db.query.messages.findFirst({
      where: and(
        eq(messages.assignmentId, assignment.id),
        eq(messages.senderRole, senderRole)
      ),
      orderBy: (messagesTable, { desc }) => [desc(messagesTable.createdAt)],
    });

    const [inserted] = await db
      .insert(messages)
      .values({
        assignmentId: assignment.id,
        senderRole,
        body: validation.data.body,
      })
      .returning();

    const shouldEmail = !previousMessage ||
      inserted.createdAt.getTime() - previousMessage.createdAt.getTime() >= EMAIL_THROTTLE_MS;

    if (shouldEmail) {
      const recipientMembershipId = senderRole === 'giver'
        ? assignment.receiverMembershipId
        : assignment.giverMembershipId;

      const recipient = await db.query.memberships.findFirst({
        where: eq(memberships.id, recipientMembershipId),
        with: { user: true },
      });

      if (recipient) {
        const threadLabel = senderRole === 'giver' ? 'your recipient' : 'your Secret Santa';
        const magicLink = `${process.env.APP_URL || 'http://localhost:3000'}/f/${familyId}`;
        const text = [
          `You have a new anonymous message from ${threadLabel}.`,
          '',
          validation.data.body,
          '',
          `Open Secret Santa: ${magicLink}`,
        ].join('\n');
        const html = `
          <p>You have a new anonymous message from ${threadLabel}:</p>
          <blockquote style="border-left: 3px solid #C41E3A; padding-left: 12px;">${validation.data.body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</blockquote>
          <p><a href="${magicLink}" style="color: #C41E3A;">Open Secret Santa</a></p>
          <p>Or copy and paste this link:</p>
          <p style="word-break: break-all;"><code>${magicLink}</code></p>
        `;

        try {
          await sendEmail({
            to: recipient.user.email,
            subject: 'New anonymous Secret Santa message',
            text,
            html,
          });
        } catch (emailError) {
          console.error('Anonymous message email error:', emailError);
        }
      }
    }

    return NextResponse.json({ message: inserted });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      const status = error.message === 'Not authenticated' ? 401 : 403;
      return NextResponse.json({ error: error.message }, { status });
    }
    if (error instanceof Error && error.message.startsWith('Family must be')) {
      return NextResponse.json({ error: 'Messaging is closed for this family' }, { status: 403 });
    }
    console.error('Send anonymous message error:', error);
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 });
  }
}
