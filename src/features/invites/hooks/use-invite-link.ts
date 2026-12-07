import * as Linking from 'expo-linking';
import { Share } from 'react-native';

import { useAppServices } from '@/bootstrap/services-context';

import { joinLinkQuery } from '../domain/join-link';

/** Builds and shares `tripledger://join?tripId=…&name=…` for one invitee. */
export function useInviteLink(tripId: string) {
  const { haptics } = useAppServices();
  const linkFor = (name: string) => {
    const { path, queryParams } = joinLinkQuery(tripId, name);
    return Linking.createURL(path, { queryParams });
  };
  return {
    linkFor,
    share: async (name: string, tripName: string) => {
      const url = linkFor(name);
      haptics.selection();
      await Share.share({ message: `${name}, join "${tripName}" on TripLedger: ${url}`, url });
    },
  };
}
