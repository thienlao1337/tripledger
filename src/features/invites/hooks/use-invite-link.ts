import * as Linking from 'expo-linking';

import { useAppServices } from '@/bootstrap/services-context';
import { shareText } from '@/core/platform/share-text';

import { joinLinkQuery } from '../domain/join-link';

/** Builds and shares `tripledger://join?tripId=…&name=…` (on web: `https://…/join?…`) for one invitee. */
export function useInviteLink(tripId: string) {
  const { haptics } = useAppServices();
  const linkFor = (name: string) => {
    const { path, queryParams } = joinLinkQuery(tripId, name);
    return Linking.createURL(path, { queryParams });
  };
  return {
    linkFor,
    /** `copied`: there was no share sheet, so the message is on the clipboard. */
    share: (name: string, tripName: string) => {
      const url = linkFor(name);
      haptics.selection();
      return shareText(`${name}, join "${tripName}" on TripLedger: ${url}`, url);
    },
  };
}
