import { AsyncLocalStorage } from "node:async_hooks";

export const participantViewContext = new AsyncLocalStorage<boolean>();
export const isParticipantView = () => participantViewContext.getStore() === true;
export const PARTICIPANT_VIEW_END_PATH = "/auth/participant-view/end";
export const PARTICIPANT_VIEW_MESSAGE = "This participant view is read-only. Return to staff to make changes.";
