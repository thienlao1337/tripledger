import { IconButton } from '@/shared/ui';

import { useInviteLink } from '../hooks/use-invite-link';

type InviteButtonProps = { tripId: string; tripName: string; name: string };

/** Shares `tripledger://join?tripId=…&name=…` so this person can add the trip on their phone. */
export function InviteButton({ tripId, tripName, name }: InviteButtonProps) {
  const invite = useInviteLink(tripId);
  return (
    <IconButton
      icon="share"
      size={38}
      accessibilityLabel={`Share an invite link with ${name}`}
      onPress={() => void invite.share(name, tripName)}
    />
  );
}
