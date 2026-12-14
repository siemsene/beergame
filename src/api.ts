import { HttpsCallableResult, httpsCallable } from "firebase/functions";
import { signInAnonymously } from "firebase/auth";
import { auth, functions } from "./firebase";
import { GameConfig, Role, TutorialStatus } from "./logic/gameModel";
import { BeerAvatar } from "./logic/avatar";

let pendingAnon: Promise<unknown> | null = null;
/** Signs in anonymously unless someone is already signed in. */
export async function ensurePlayerAuth() {
  if (auth.currentUser) {
    return;
  }
  if (!pendingAnon) {
    pendingAnon = signInAnonymously(auth).finally(() => {
      pendingAnon = null;
    });
  }
  await pendingAnon;
}

export interface JoinOrResumeResponse {
  mode: "created" | "reconnected" | "waiting";
  playerId: string;
  role: string;
  sessionToken: string;
}

const submitInstructorApplicationFn = httpsCallable<
  { name: string; institution: string; country: string },
  { status: string; role: string; verificationEmailSent?: boolean }
>(functions, "submitInstructorApplication");

const ensureAdminProfileFn = httpsCallable<
  Record<string, never>,
  { created: boolean }
>(functions, "ensureAdminProfile");

const syncEmailVerifiedFn = httpsCallable<
  Record<string, never>,
  { emailVerified: boolean }
>(functions, "syncEmailVerified");

const requestVerificationEmailFn = httpsCallable<
  Record<string, never>,
  { alreadyVerified: boolean; sent: boolean }
>(functions, "requestVerificationEmail");

const adminNudgeInstructorFn = httpsCallable<
  { instructorUid: string },
  { alreadyVerified: boolean; sent: boolean }
>(functions, "adminNudgeInstructor");

const adminReviewInstructorFn = httpsCallable<
  { instructorUid: string; decision: "approve" | "reject" },
  { status: string; emailSent?: boolean }
>(functions, "adminReviewInstructor");

const adminRevokeInstructorFn = httpsCallable<
  { instructorUid: string },
  { status: string; emailSent?: boolean }
>(functions, "adminRevokeInstructor");

const adminDeleteInstructorFn = httpsCallable<
  { instructorUid: string },
  { deleted: boolean }
>(functions, "adminDeleteInstructor");

const createSessionFn = httpsCallable<
  { notes: string; config: GameConfig },
  { gameCode: string }
>(functions, "createSession");

const deleteSessionFn = httpsCallable<
  { gameCode: string },
  { deleted: boolean }
>(functions, "deleteSession");

const joinOrResumePlayerFn = httpsCallable<
  { gameCode: string; name: string },
  JoinOrResumeResponse
>(functions, "joinOrResumePlayer");

export interface SubmitOrderInput {
  gameCode: string;
  playerId: string;
  sessionToken: string;
  /** The student's own order; ignored when source is "advisor". */
  order?: number;
  /** "advisor": let the order advisor place this week's order (delegation). */
  source?: "own" | "advisor";
  /** Milliseconds from when ordering opened to submitting. */
  decisionMs?: number;
}

const submitPlayerOrderFn = httpsCallable<SubmitOrderInput, { ok: boolean; order: number | null }>(
  functions,
  "submitPlayerOrder"
);

const heartbeatPlayerFn = httpsCallable<
  { gameCode: string; playerId: string; sessionToken: string },
  { ok: boolean; serverTime: number }
>(functions, "heartbeatPlayer");

function unwrap<T>(result: HttpsCallableResult<T>): T {
  return result.data;
}

export async function submitInstructorApplication(input: {
  name: string;
  institution: string;
  country: string;
}) {
  return unwrap(await submitInstructorApplicationFn(input));
}

export async function ensureAdminProfile() {
  return unwrap(await ensureAdminProfileFn({}));
}

export async function syncEmailVerified() {
  return unwrap(await syncEmailVerifiedFn({}));
}

export async function requestVerificationEmail() {
  return unwrap(await requestVerificationEmailFn({}));
}

export async function adminNudgeInstructor(input: { instructorUid: string }) {
  return unwrap(await adminNudgeInstructorFn(input));
}

export async function adminReviewInstructor(input: {
  instructorUid: string;
  decision: "approve" | "reject";
}) {
  return unwrap(await adminReviewInstructorFn(input));
}

export async function adminRevokeInstructor(input: { instructorUid: string }) {
  return unwrap(await adminRevokeInstructorFn(input));
}

export async function adminDeleteInstructor(input: { instructorUid: string }) {
  return unwrap(await adminDeleteInstructorFn(input));
}

export async function createSession(input: { notes: string; config: GameConfig }) {
  return unwrap(await createSessionFn(input));
}

export async function deleteSession(input: { gameCode: string }) {
  return unwrap(await deleteSessionFn(input));
}

export async function joinOrResumePlayer(input: {
  gameCode: string;
  name: string;
}) {
  await ensurePlayerAuth();
  return unwrap(await joinOrResumePlayerFn(input));
}

export async function submitPlayerOrder(input: SubmitOrderInput) {
  await ensurePlayerAuth();
  return unwrap(await submitPlayerOrderFn(input));
}

export async function heartbeatPlayer(input: {
  gameCode: string;
  playerId: string;
  sessionToken: string;
}) {
  await ensurePlayerAuth();
  return unwrap(await heartbeatPlayerFn(input));
}

const setTutorialStatusFn = httpsCallable<
  { gameCode: string; playerId: string; sessionToken: string; status: TutorialStatus },
  { ok: boolean; status: TutorialStatus }
>(functions, "setTutorialStatus");

export async function setTutorialStatus(input: {
  gameCode: string;
  playerId: string;
  sessionToken: string;
  status: TutorialStatus;
}) {
  await ensurePlayerAuth();
  return unwrap(await setTutorialStatusFn(input));
}

const setPlayerAvatarFn = httpsCallable<
  { gameCode: string; playerId: string; sessionToken: string; avatar: BeerAvatar },
  { ok: boolean; avatar: BeerAvatar }
>(functions, "setPlayerAvatar");

export async function setPlayerAvatar(input: {
  gameCode: string;
  playerId: string;
  sessionToken: string;
  avatar: BeerAvatar;
}) {
  await ensurePlayerAuth();
  return unwrap(await setPlayerAvatarFn(input));
}

export interface PracticeStartResponse {
  runId: string;
  seed: number;
  role: Role;
}

export interface PracticeSubmitResponse {
  chainCost: number;
  ownCost: number;
  benchmarkCost: number;
  score: number;
  rank: number;
  totalForRole: number;
}

const startPracticeGameFn = httpsCallable<{ role: Role }, PracticeStartResponse>(
  functions,
  "startPracticeGame"
);

const submitPracticeScoreFn = httpsCallable<
  { runId: string; orders: number[]; name: string; avatar?: BeerAvatar },
  PracticeSubmitResponse
>(functions, "submitPracticeScore");

export async function startPracticeGame(input: { role: Role }) {
  await ensurePlayerAuth();
  return unwrap(await startPracticeGameFn(input));
}

export async function submitPracticeScore(input: {
  runId: string;
  orders: number[];
  name: string;
  avatar?: BeerAvatar;
}) {
  await ensurePlayerAuth();
  return unwrap(await submitPracticeScoreFn(input));
}
