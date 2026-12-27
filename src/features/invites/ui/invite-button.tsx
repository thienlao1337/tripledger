import { IconButton, notify } from '@/shared/ui';

import { useInviteLink } from '../hooks/use-invite-link';

type InviteButtonProps = { tripId: string; tripName: string; name: string };

/** Shares an invite link so this person can open the trip on their own phone. */
export function InviteButton({ tripId, tripName, name }: InviteButtonProps) {
  const invite = useInviteLink(tripId);
  const share = async () => {
    try {
      const { copied } = await invite.share(name, tripName);
      if (copied) notify('Invite link copied', `Send it to ${name}: opening it adds the trip to their device.`);
    } catch {
      notify('Could not share the link', invite.linkFor(name));
    }
  };
  return (
    <IconButton
      icon="share"
      size={38}
      accessibilityLabel={`Share an invite link with ${name}`}
      onPress={() => void share()}
    />
  );
}
