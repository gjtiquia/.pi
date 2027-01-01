import { createContext, useContext } from 'react';
import type { Account, Draft, Message, Post, Preferences, PushLevel, Room, Target, Team, Thread, Upload, User } from './model';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

export type Routes = {
  Home: undefined;
  Conversation: Target;
  Settings: undefined;
  Login: undefined;
  Setup: undefined;
};
export type Screen<Name extends keyof Routes> = NativeStackScreenProps<Routes, Name>;

export const light = {
  bg: '#FFFFFF', surface: '#F5F6F9', raised: '#FFFFFF', text: '#182333', muted: '#596475', line: '#DFE4EB',
  accent: '#006958', tint: '#D8F6EB', danger: '#BA3043', badge: '#BC3850', onAccent: '#FFFFFF',
};
export const dark: typeof light = {
  bg: '#101820', surface: '#19242F', raised: '#22313F', text: '#F1F6FA', muted: '#A8B7C8', line: '#314150',
  accent: '#65E5C4', tint: '#173D38', danger: '#FF8796', badge: '#BB3751', onAccent: '#0D2420',
};

export type Workspace = {
  account: Account;
  accounts: Account[];
  team?: Team;
  teams: Team[];
  rooms: Room[];
  users: Record<string, User>;
  threads: Thread[];
  saved: Set<string>;
  status: 'connecting' | 'online' | 'offline' | 'expired' | 'demo';
  lastSync?: number;
  problem?: string;
  colors: typeof light;
  prefs: Preferences;
  // Increments when stored message rows or delivery state change.
  revision: number;
  selectTeam(id: string): void;
  selectAccount(id: string): void;
  refreshAsync(): Promise<void>;
  toggleFavorite(channelId: string): void;
  setChannelPush(channelId: string, level: PushLevel): void;
  toggleMute(channelId: string): void;
  markUnread(post: Post): void;
  caughtUp?: string;
  markReadAsync(target: Target, latestId: string): Promise<boolean>;
  search(query: string): Post[];
  searchServerAsync(query: string): Promise<Post[]>;
  savedPosts(): Post[];
  pinsAsync(channelId: string): Promise<Post[]>;
  openDirectAsync(userId: string): Promise<string>;
  findUsersAsync(query: string): Promise<User[]>;
  messages(target: Target, limit: number, retainFrom?: string): Message[];
  // active conversation for sync; cleanup must release the previous target
  watch(target: Target): () => void;
  olderAsync(target: Target, before: string): Promise<boolean>;
  getDraft(target: Target): Draft;
  setDraft(target: Target, draft: Draft): void;
  send(target: Target, draft: Draft): void;
  retry(id: string): void;
  cancel(id: string): void;
  editAsync(message: Message, text: string): Promise<void>;
  deleteAsync(message: Message): Promise<void>;
  reactAsync(post: Post, emojiName: string): Promise<void>;
  toggleSaveAsync(post: Post): Promise<void>;
  togglePinAsync(post: Post): Promise<void>;
  permalink(post: Post): string;
  resolvePermalinkAsync(url: string): Promise<Target | undefined>;
  // Download privately into account storage and return a local file URI. Never expose bearer credentials in UI.
  downloadAsync(fileId: string, name: string): Promise<string>;
  // Copy from picker cache into account storage before adding to a draft.
  keepAsync(file: Upload): Promise<Upload>;
};
export const WorkspaceContext = createContext<Workspace | null>(null);
export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error('Sign in to open this workspace.');
  return workspace;
}
