import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { db, assignments, messages } from '@/lib/db';
import { requireMember, UnauthorizedError } from '@/lib/auth/guards';

/**
 * Get unread anonymous messages count for a family
 */
export async function GET(
  _request: NextRequest,
  props: { params: Promise<{ familyId: string }> }
) {
  const params = await props.params;
  const familyId = parseInt(params.familyId);

  try {
    const { membership } = await requireMember(familyId);

    const givenAssignment = await db.query.assignments.findFirst({
      where: and(
        eq(assignments.familyId, familyId),
        eq(assignments.giverMembershipId, membership.id)
      ),
    });

    const receivedAssignment = await db.query.assignments.findFirst({
      where: and(
        eq(assignments.familyId, familyId),
        eq(assignments.receiverMembershipId, membership.id)
      ),
    });

    let santa = 0;
    let recipient = 0;

    if (receivedAssignment) {
      const unreadSantaMessages = await db.query.messages.findMany({
        where: and(
          eq(messages.assignmentId, receivedAssignment.id),
          eq(messages.senderRole, 'giver'),
          isNull(messages.readAt)
        ),
        columns: { id: true },
      });
      santa = unreadSantaMessages.length;
    }

    if (givenAssignment) {
      const unreadRecipientMessages = await db.query.messages.findMany({
        where: and(
          eq(messages.assignmentId, givenAssignment.id),
          eq(messages.senderRole, 'receiver'),
          isNull(messages.readAt)
        ),
        columns: { id: true },
      });
      recipient = unreadRecipientMessages.length;
    }

    return NextResponse.json({ santa, recipient });
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error('Get unread anonymous messages error:', error);
    return NextResponse.json({ error: 'Failed to load unread messages' }, { status: 500 });
  }
}
