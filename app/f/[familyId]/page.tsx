'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { CreateExclusionModal } from '@/app/_components/exclusions/createExclusionModal';
import { DeleteExclusionModal } from '@/app/_components/exclusions/deleteExclusionModal';
import { FamilyMemberData } from '@/app/_components/types/family';
import { Exclusion, MemberExclusions } from '@/app/_components/types/exclusion';

export default function FamilyPage() {
  const params = useParams();
  const familyId = params.familyId;

  const [family, setFamily] = useState<FamilyMemberData | null>(null);
  const [myExclusions, setMyExclusions] = useState<MemberExclusions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showExclusionModal, setShowExclusionModal] = useState(false);
  const [exclusionToDelete, setExclusionToDelete] = useState<Exclusion | null>(null);

  const [itemPrices, setItemPrices] = useState<Record<number, { price: number; currency?: string }>>({});
  const [unreadMessages, setUnreadMessages] = useState({ santa: 0, recipient: 0 });
  const [recipientThread, setRecipientThread] = useState<{
    messages: Array<{ id: number; senderRole: 'giver' | 'receiver'; body: string; createdAt: string; readAt: string | null }>;
    recipientName?: string;
  } | null>(null);
  const [santaThread, setSantaThread] = useState<{
    messages: Array<{ id: number; senderRole: 'giver' | 'receiver'; body: string; createdAt: string; readAt: string | null }>;
  } | null>(null);
  const [recipientDraft, setRecipientDraft] = useState('');
  const [santaDraft, setSantaDraft] = useState('');
  const [sendingRecipient, setSendingRecipient] = useState(false);
  const [sendingSanta, setSendingSanta] = useState(false);

  const canEditWishlistStatues = ['open', 'locked'];

  useEffect(() => {
    // Reset states when familyId changes
    setFamily(null);
    setMyExclusions(null);
    setError('');
    setLoading(true);

    fetchFamily();
  }, [familyId]);

  useEffect(() => {
    if (!family?.myAssignment) return;

    const matchedMember = family.members.find(
      (member) => !member.isYou && member.displayName === family.myAssignment?.receiver
    );

    if (!matchedMember) return;

    const itemsWithUrls = matchedMember.wishlistItems.filter((item) => item.url);
    if (itemsWithUrls.length === 0) return;

    let cancelled = false;

    Promise.all(
      itemsWithUrls.map(async (item) => {
        try {
          const response = await fetch(`/api/families/${familyId}/wishlist/${item.id}/price`);
          if (!response.ok) return null;
          const price = await response.json();
          return typeof price.price === 'number' ? { id: item.id, price } : null;
        } catch {
          return null;
        }
      })
    ).then((results) => {
      if (cancelled) return;

      const nextPrices: Record<number, { price: number; currency?: string }> = {};
      for (const result of results) {
        if (result) nextPrices[result.id] = result.price;
      }
      setItemPrices(nextPrices);
    });

    return () => {
      cancelled = true;
    };
  }, [family, familyId]);

  useEffect(() => {
    if (!family || family.status === 'open') return;

    let cancelled = false;

    async function fetchThreads() {
      const [unreadResponse, recipientResponse, santaResponse] = await Promise.all([
        fetch(`/api/families/${familyId}/messages/unread`).catch(() => null),
        fetch(`/api/families/${familyId}/messages/recipient`).catch(() => null),
        fetch(`/api/families/${familyId}/messages/santa`).catch(() => null),
      ]);

      if (cancelled) return;

      if (unreadResponse?.ok) {
        const data = await unreadResponse.json();
        setUnreadMessages({ santa: data.santa || 0, recipient: data.recipient || 0 });
      }

      setRecipientThread(recipientResponse?.ok ? await recipientResponse.json() : null);
      setSantaThread(santaResponse?.ok ? await santaResponse.json() : null);
    }

    fetchThreads();
    return () => {
      cancelled = true;
    };
  }, [family, familyId]);

  async function fetchFamily() {
    try {
      const response = await fetch(`/api/families/${familyId}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });

      // If the user is not authenticated, redirect to the home page
      if (response.status === 401) {
        window.location.replace('/');
        return;
      }

      if (!response.ok) throw new Error('Failed to fetch family');
      const data: FamilyMemberData = await response.json();
      setFamily(data);

      const exclusionsResponse = await fetch(`/api/families/${familyId}/exclusions`);
      if (!exclusionsResponse.ok) throw new Error('Failed to fetch exclusions');
      const exclusionData: MemberExclusions = await exclusionsResponse.json();
      setMyExclusions(exclusionData);
    } catch (err) {
      setError('Failed to load family. Please try again.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  function formatPrice(price: { price: number; currency?: string }) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: price.currency || 'USD',
        maximumFractionDigits: 2,
      }).format(price.price);
    } catch {
      return `$${price.price.toFixed(2)}`;
    }
  }

  async function sendRecipientMessage() {
    if (!recipientDraft.trim() || sendingRecipient) return;

    setSendingRecipient(true);
    try {
      const response = await fetch(`/api/families/${familyId}/messages/recipient`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: recipientDraft }),
      });
      if (response.ok) {
        setRecipientDraft('');
        const threadResponse = await fetch(`/api/families/${familyId}/messages/recipient`);
        if (threadResponse.ok) setRecipientThread(await threadResponse.json());
      }
    } finally {
      setSendingRecipient(false);
    }
  }

  async function sendSantaMessage() {
    if (!santaDraft.trim() || sendingSanta) return;

    setSendingSanta(true);
    try {
      const response = await fetch(`/api/families/${familyId}/messages/santa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: santaDraft }),
      });
      if (response.ok) {
        setSantaDraft('');
        const threadResponse = await fetch(`/api/families/${familyId}/messages/santa`);
        if (threadResponse.ok) setSantaThread(await threadResponse.json());
      }
    } finally {
      setSendingSanta(false);
    }
  }

  if (loading) {
    return <div className="text-center text-gray-600">Loading family...</div>;
  }

  if (error || !family) {
    return (
      <div className="text-center space-y-4">
        <p className="text-red-600 font-bold">{error || 'Family not found'}</p>
        <a href="/families" className="text-santa-red hover:underline">
          ← Back to my families
        </a>
      </div>
    );
  }

  const yourId = family.members.find((m) => m.isYou)?.id;
  if (!yourId) {
    return (
      <div className="text-center space-y-4">
        <p className="text-red-600 font-bold">You are not a member of this family.</p>
        <a href="/families" className="text-santa-red hover:underline">
          ← Back to my families
        </a>
      </div>
    );
  }

  const matchedMember = family.myAssignment
    ? family.members.find(
        (member) => !member.isYou && member.displayName === family.myAssignment?.receiver
      ) || null
    : null;

  return (
    <div className="space-y-8">
      <div className="flex justify-between items-start">
        <div>
          <h2 className="text-3xl font-bold">{family.name}</h2>
          <p className="text-gray-600 mt-1">
            Code: <span className="font-mono font-bold">{family.code}</span> • 
            {' '}{family.status === 'open' ? '🟢 Open' : family.status === 'locked' ? '🔒 Locked' : family.status === 'day_of' ? '🎉 Day Of' : '✓ Completed'}
          </p>
        </div>
        {family.isHost && (
          <a
            href={`/f/${familyId}/host`}
            className="bg-santa-red text-white px-4 py-2 rounded font-medium hover:bg-red-700 transition"
          >
            Host Controls
          </a>
        )}
      </div>

      {family.myAssignment && family.status !== 'open' && (
        <div className="bg-santa-red text-white rounded-lg p-6">
          <h3 className="text-lg font-bold mb-2">🎁 Your Match</h3>
          <p className="text-lg">{family.myAssignment.receiver}</p>
          {family.myAssignment.budget && (
            <p className="text-sm mt-2">Budget: ${family.myAssignment.budget}</p>
          )}
          {family.myAssignment.exchangeDate && (
            <p className="text-sm">Exchange: {new Date(family.myAssignment.exchangeDate).toLocaleDateString()}</p>
          )}

          {matchedMember && (
            <div className="mt-4 space-y-2">
              <h4 className="text-sm font-bold uppercase tracking-wide text-red-100">Wishlist</h4>
              {matchedMember.wishlistItems.length === 0 ? (
                <p className="text-sm text-red-50 italic">No wishlist items yet</p>
              ) : (
                <ul className="space-y-2">
                  {matchedMember.wishlistItems.map((item) => (
                    <li key={item.id} className="text-sm bg-white/10 rounded p-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="font-medium">{item.title}</div>
                        {itemPrices[item.id] && (
                          <div className="text-sm font-bold text-red-50 whitespace-nowrap">
                            {formatPrice(itemPrices[item.id])}
                          </div>
                        )}
                      </div>
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-white underline hover:text-red-100 text-xs"
                        >
                          View
                        </a>
                      )}
                      {item.notes && <p className="text-red-50 text-xs mt-1">{item.notes}</p>}
                    </li>
                  ))}
                </ul>
              )}

              {recipientThread && (
                <div className="mt-4 border-t border-red-300 pt-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <h4 className="text-sm font-bold uppercase tracking-wide text-red-100">Ask anonymously</h4>
                    {unreadMessages.recipient > 0 && (
                      <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-santa-red">
                        {unreadMessages.recipient} unread
                      </span>
                    )}
                  </div>
                  {recipientThread.messages.length > 0 && (
                    <div className="max-h-48 space-y-2 overflow-y-auto">
                      {recipientThread.messages.map((message) => (
                        <div key={message.id} className={`rounded p-2 text-sm ${message.senderRole === 'giver' ? 'ml-6 bg-white/15' : 'mr-6 bg-black/10'}`}>
                          <div className="text-xs font-bold text-red-100">{message.senderRole === 'giver' ? 'You' : 'Recipient'}</div>
                          <div>{message.body}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {(family.status === 'locked' || family.status === 'day_of') && (
                    <div className="flex gap-2">
                      <input value={recipientDraft} onChange={(event) => setRecipientDraft(event.target.value)} maxLength={1000} placeholder="Ask your recipient a question..." className="min-w-0 flex-1 rounded px-3 py-2 text-gray-900" disabled={sendingRecipient} />
                      <button type="button" onClick={sendRecipientMessage} disabled={sendingRecipient || !recipientDraft.trim()} className="rounded bg-white px-3 py-2 text-sm font-bold text-santa-red disabled:opacity-50">
                        {sendingRecipient ? 'Sending...' : 'Send'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {santaThread && (santaThread.messages?.length ?? 0) > 0 && family.status !== 'open' && (
        <div className="rounded-lg border border-gray-200 p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold">Messages from your Secret Santa</h3>
            {unreadMessages.santa > 0 && (
              <span className="rounded-full bg-santa-red px-2 py-0.5 text-xs font-bold text-white">
                {unreadMessages.santa} unread
              </span>
            )}
          </div>

          {santaThread.messages.length > 0 ? (
            <div className="max-h-64 space-y-2 overflow-y-auto">
              {santaThread.messages.map((message) => (
                <div key={message.id} className={`rounded p-3 text-sm ${message.senderRole === 'receiver' ? 'ml-8 bg-gray-100' : 'mr-8 bg-red-50'}`}>
                  <div className="text-xs font-bold text-gray-600">
                    {message.senderRole === 'receiver' ? 'You' : 'Secret Santa'}
                  </div>
                  <div>{message.body}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-600 italic">No anonymous messages yet.</p>
          )}

          {(family.status === 'locked' || family.status === 'day_of') && (
            <div className="flex gap-2">
              <input
                value={santaDraft}
                onChange={(event) => setSantaDraft(event.target.value)}
                maxLength={1000}
                placeholder="Reply anonymously..."
                className="min-w-0 flex-1 rounded border border-gray-300 px-3 py-2"
                disabled={sendingSanta}
              />
              <button
                type="button"
                onClick={sendSantaMessage}
                disabled={sendingSanta || !santaDraft.trim()}
                className="rounded bg-santa-red px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {sendingSanta ? 'Sending...' : 'Send'}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="space-y-4">
        <h3 className="text-xl font-bold">Members & Wishlists</h3>
        <div className="grid gap-4">
          {family.members.map((member) => (
            <div key={member.id} className="border border-gray-200 rounded-lg p-4">
              <div className="flex justify-between items-center mb-3">
                <h4 className="font-bold text-lg">
                  {member.displayName}
                  {member.isYou && ' (You)'}
                </h4>
              </div>

              {member.wishlistItems.length === 0 ? (
                <p className="text-gray-600 text-sm italic">No wishlist items yet</p>
              ) : (
                <ul className="space-y-2">
                  {member.wishlistItems.map((item) => (
                    <li key={item.id} className="text-sm bg-gray-50 p-2 rounded">
                      <div className="font-medium">{item.title}</div>
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-santa-red hover:underline text-xs"
                        >
                          View
                        </a>
                      )}
                      {item.notes && <p className="text-gray-600 text-xs mt-1">{item.notes}</p>}
                      {itemPrices[item.id] && (
                        <p className="text-red-50 text-xs mt-1">
                          Price: {formatPrice(itemPrices[item.id])}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {member.isYou && (canEditWishlistStatues.includes(family.status)) && (
                <a
                  href={`/f/${familyId}/wishlist`}
                  className="mt-3 text-santa-red hover:underline text-sm font-medium"
                >
                  Edit your wishlist →
                </a>
              )}
            </div>
          ))}
        </div>
        <div className="space-y-4">
        <h3 className="text-xl font-bold">Your Exclusions ({myExclusions?.exclusions?.length || 0})</h3>
        {myExclusions?.exclusions.length === 0 ? (
          <p className="text-gray-600">No exclusions</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {myExclusions?.exclusions.map((ex) => (
              <div
                key={ex.id}
                className="inline-flex items-center gap-3 bg-gray-50 border border-gray-200 rounded-lg pl-3 pr-2 py-2 text-sm"
              >
                <span>
                  You ↔ {ex.displayName} {ex.createdByMe ? '' : '(Host added)'}
                </span>
                {family.status === 'open' && (
                  <button
                    onClick={() => setExclusionToDelete({ memberAId: ex.membershipId, memberBId: yourId, memberA: ex.displayName, memberB: 'You' })}
                    aria-label={`Remove exclusion between You and ${ex.displayName}`}
                    className="text-gray-400 hover:text-santa-red px-1"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {family.status === 'open' && (
          <button
            onClick={() => setShowExclusionModal(true)}
            className="text-white bg-santa-red px-4 py-2 rounded font-medium hover:bg-red-500"
          >
            {'Add Exclusions'}
          </button>
        )}
      </div>
      </div>

      <div className="border-t pt-4">
        <a href="/families" className="text-gray-600 hover:text-gray-900 text-sm font-medium">
          ← Back to my families
        </a>
      </div>

      {/* Modals */}
      <CreateExclusionModal
        open={showExclusionModal}
        onClose={() => setShowExclusionModal(false)}
        familyId={familyId as string}
        members={family.members}
        exclusions={myExclusions?.exclusions?.map((e) => ({ memberAId: e.membershipId, memberBId: yourId })) || []}
        onCreated={fetchFamily}
        isHost={family.isHost}
        currentMembershipId={family.isHost ? undefined : yourId}
      />
      <DeleteExclusionModal
        exclusion={exclusionToDelete}
        onClose={() => setExclusionToDelete(null)}
        familyId={familyId as string}
        onDeleted={fetchFamily}
      />
    </div>
  );
}
