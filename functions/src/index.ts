import * as crypto from "crypto";
import * as admin from "firebase-admin";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onMessagePublished } from "firebase-functions/v2/pubsub";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret } from "firebase-functions/params";
import * as logger from "firebase-functions/logger";
import { CloudBillingClient } from "@google-cloud/billing";
import { scorePractice, validatePracticeOrders, PRACTICE_WEEKS } from "./shared/practice";
import { avatarOrDefault, sanitizeAvatar } from "./shared/avatar";
import { adviceChoiceOf, adviseOrder } from "./shared/advisor";
import { effectiveConfig, sanitizeExperiment } from "./shared/experiment";
import { advisorModeOf, AdviceRecord, GameConfig, TeamState } from "./shared/gameModel";

admin.initializeApp();

const db = admin.firestore();
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const MAIL_FROM = defineSecret("MAIL_FROM");
const ADMIN_EMAIL = defineSecret("ADMIN_EMAIL");
const APP_BASE_URL = defineSecret("APP_BASE_URL");
const EMAIL_SECRETS = [RESEND_API_KEY, MAIL_FROM, APP_BASE_URL];

/** Minimum time between admin nudges to the same applicant. */
const NUDGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

type UserRole = "admin" | "instructor";
type InstructorStatus = "pending" | "approved" | "rejected" | "revoked";
type GameStatus = "lobby" | "in_progress" | "ended";
type Role = "retailer" | "wholesaler" | "distributor" | "factory";

interface InstructorDoc {
  email: string;
  name: string;
  institution: string;
  country: string;
  role: UserRole;
  status: InstructorStatus;
  emailVerified?: boolean;
  verificationEmailSentAt?: admin.firestore.Timestamp;
  lastNudgedAt?: admin.firestore.Timestamp;
  nudgeCount?: number;
  reviewedBy: string | null;
  reviewedAt: admin.firestore.Timestamp | null;
  createdAt: admin.firestore.Timestamp;
  sessionsCreatedCount: number;
  playersJoinedCount: number;
}

interface GameConfigInput {
  nWeeks?: number;
  inventoryCost?: number;
  backlogCost?: number;
  customerDemand?: number[];
  extraOrderDelay?: boolean;
  displayUpstreamBackorders?: boolean;
  showInventoryPosition?: boolean;
  robotStyle?: string;
  maxOrder?: number;
  tutorial?: boolean;
  avatars?: boolean;
  syncWeeks?: boolean;
  advisor?: string;
  experiment?: unknown;
}

function normalizeName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ").replaceAll("/", "_");
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function newSessionToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

function isTimestampExpired(ts: unknown): boolean {
  if (!(ts instanceof admin.firestore.Timestamp)) {
    return false;
  }
  return ts.toMillis() <= Date.now();
}

function parseGameCode(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpsError("invalid-argument", "gameCode is required.");
  }
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z2-9]{4,8}$/.test(code)) {
    throw new HttpsError("invalid-argument", "Invalid game code format.");
  }
  return code;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Same rule as src/logic/orderLimits.ts: the weekly order cap, 200 unless set.
const DEFAULT_MAX_ORDER = 200;
function maxOrderOf(raw: unknown): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 10) return DEFAULT_MAX_ORDER;
  return Math.min(100_000, Math.round(value));
}

function sanitizeConfig(input?: GameConfigInput) {
  const nWeeks = Math.max(1, Math.round(Number(input?.nWeeks ?? 40)));
  const inventoryCost = Math.max(0, Number(input?.inventoryCost ?? 0.5));
  const backlogCost = Math.max(0, Number(input?.backlogCost ?? 1.0));
  const customerDemand = Array.from({ length: nWeeks }, (_, i) => (i < 4 ? 4 : 8));

  return {
    nWeeks,
    inventoryCost,
    backlogCost,
    customerDemand,
    extraOrderDelay: Boolean(input?.extraOrderDelay),
    displayUpstreamBackorders: Boolean(input?.displayUpstreamBackorders),
    showInventoryPosition: Boolean(input?.showInventoryPosition),
    robotStyle: input?.robotStyle === "steady" ? "steady" : "human",
    maxOrder: maxOrderOf(input?.maxOrder),
    tutorial: input?.tutorial !== false,
    avatars: input?.avatars !== false,
    syncWeeks: input?.syncWeeks === true,
    advisor: advisorModeOf({ advisor: input?.advisor as GameConfig["advisor"] }),
    experiment: sanitizeExperiment(input?.experiment),
  };
}

function requireAuthUid(request: { auth?: { uid?: string } | null }): string {
  const uid = request.auth?.uid;
  if (!uid) {
    throw new HttpsError("unauthenticated", "Authentication is required.");
  }
  return uid;
}

async function getInstructorDoc(uid: string) {
  return db.collection("instructors").doc(uid).get();
}

async function enforceRateLimit(
  uid: string,
  key: string,
  maxCalls: number,
  windowSec: number
): Promise<void> {
  const ref = db.collection("rateLimits").doc(`${uid}_${key}`);
  const now = Date.now();
  const windowMs = windowSec * 1000;
  const snap = await ref.get();

  if (!snap.exists) {
    await ref.set({ count: 1, windowStart: now, updatedAt: now });
    return;
  }

  const data = snap.data() as { count?: number; windowStart?: number };
  const windowStart = typeof data.windowStart === "number" ? data.windowStart : 0;
  const count = typeof data.count === "number" ? data.count : 0;

  if (now - windowStart >= windowMs) {
    await ref.set({ count: 1, windowStart: now, updatedAt: now });
    return;
  }

  if (count >= maxCalls) {
    throw new HttpsError(
      "resource-exhausted",
      "Too many requests. Please slow down and try again shortly."
    );
  }

  await ref.update({
    count: admin.firestore.FieldValue.increment(1),
    updatedAt: now,
  });
}

async function requireAdmin(uid: string): Promise<admin.firestore.DocumentSnapshot> {
  const snap = await getInstructorDoc(uid);
  if (!snap.exists) {
    throw new HttpsError("permission-denied", "Admin profile not found.");
  }
  const data = snap.data() as InstructorDoc;
  if (data.role !== "admin" || data.status !== "approved") {
    throw new HttpsError("permission-denied", "Admin privileges required.");
  }
  return snap;
}

async function requireApprovedInstructor(uid: string): Promise<admin.firestore.DocumentSnapshot> {
  const snap = await getInstructorDoc(uid);
  if (!snap.exists) {
    throw new HttpsError("permission-denied", "Instructor profile not found.");
  }
  const data = snap.data() as InstructorDoc;
  if (data.status !== "approved" || (data.role !== "admin" && data.role !== "instructor")) {
    throw new HttpsError("permission-denied", "Approved instructor access required.");
  }
  return snap;
}

const EMAIL_DAILY_CAP = 500;

function todayKeyUtc(): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}

async function reserveEmailQuota(): Promise<boolean> {
  const dayKey = todayKeyUtc();
  const ref = db.collection("emailQuota").doc(dayKey);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists ? Number((snap.data() as { count?: number }).count ?? 0) : 0;
    if (current >= EMAIL_DAILY_CAP) {
      return false;
    }
    tx.set(
      ref,
      {
        count: current + 1,
        dayKey,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    return true;
  });
}

interface EmailMessage {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends via Resend (https://resend.com/docs/api-reference/emails/send-email).
 * Returns false when the email was skipped (not configured / over quota);
 * throws when Resend rejects it.
 */
async function sendEmail(message: EmailMessage): Promise<boolean> {
  const apiKey = RESEND_API_KEY.value();
  const sender = MAIL_FROM.value();
  if (!apiKey || !sender) {
    logger.warn("Email secrets are not configured; skipping email", {
      to: message.to,
      subject: message.subject,
    });
    return false;
  }

  const allowed = await reserveEmailQuota();
  if (!allowed) {
    logger.warn("Daily email quota exceeded; dropping send.", {
      cap: EMAIL_DAILY_CAP,
      to: message.to,
      subject: message.subject,
    });
    return false;
  }

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: sender,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
  });

  if (!resp.ok) {
    const body = await resp.text();
    logger.error("Resend delivery failed", { status: resp.status, body, subject: message.subject });
    throw new HttpsError("internal", "Failed to send email.");
  }
  return true;
}

/** Sends an email but never throws: notification failures must not fail the caller's action. */
async function trySendEmail(message: EmailMessage): Promise<boolean> {
  try {
    return await sendEmail(message);
  } catch (err) {
    logger.error("Email send failed", { to: message.to, subject: message.subject, err });
    return false;
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Builds a plain, mobile-friendly HTML email plus a matching text version.
 * Paragraphs are plain text (escaped here); the button is optional.
 */
function renderEmail(content: {
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  footnote?: string;
}): { html: string; text: string } {
  const paragraphHtml = content.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#1f2933;">${escapeHtml(p).replace(/\n/g, "<br />")}</p>`
    )
    .join("");
  const buttonHtml = content.button
    ? `<p style="margin:24px 0;"><a href="${escapeHtml(content.button.url)}" style="display:inline-block;background:#b45309;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:6px;">${escapeHtml(content.button.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#52606d;">If the button does not work, copy this link into your browser:<br /><a href="${escapeHtml(content.button.url)}" style="color:#b45309;word-break:break-all;">${escapeHtml(content.button.url)}</a></p>`
    : "";
  const footnoteHtml = content.footnote
    ? `<p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#7b8794;">${escapeHtml(content.footnote)}</p>`
    : "";

  const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f5f2ec;">
<div style="max-width:560px;margin:0 auto;padding:32px 24px;font-family:Arial,Helvetica,sans-serif;">
<div style="background:#ffffff;border-radius:10px;padding:28px 28px 20px;">
<p style="margin:0 0 4px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#b45309;font-weight:700;">The Beer Game</p>
<h1 style="margin:0 0 20px;font-size:21px;line-height:1.3;color:#1f2933;">${escapeHtml(content.heading)}</h1>
${paragraphHtml}${buttonHtml}${footnoteHtml}
</div></div></body></html>`;

  const text = [
    content.heading,
    "",
    ...content.paragraphs.flatMap((p) => [p, ""]),
    ...(content.button ? [`${content.button.label}: ${content.button.url}`, ""] : []),
    ...(content.footnote ? [content.footnote] : []),
  ]
    .join("\n")
    .trim();

  return { html, text };
}

async function notifyAdminOfApplication(
  profile: { name: string; email: string; institution: string; country: string },
  stage: "submitted-unverified" | "submitted-verified" | "verified"
) {
  const subjects = {
    "submitted-unverified": "New instructor application (email not yet verified)",
    "submitted-verified": "New instructor application, ready for review",
    verified: "Instructor applicant verified their email, ready for review",
  } as const;
  const intros = {
    "submitted-unverified":
      "A new instructor application was submitted. The applicant has not verified their email yet, so it cannot be approved until they do. You can nudge them from the admin dashboard if it takes a while.",
    "submitted-verified": "A new instructor application was submitted and is ready for your review.",
    verified: "An applicant just verified their email. Their application is ready for your review.",
  } as const;

  const { html, text } = renderEmail({
    heading: subjects[stage],
    paragraphs: [
      intros[stage],
      `Name: ${profile.name}\nEmail: ${profile.email}\nInstitution: ${profile.institution}\nCountry: ${profile.country}`,
    ],
    button: { label: "Open admin dashboard", url: APP_BASE_URL.value() },
  });

  await trySendEmail({
    to: [ADMIN_EMAIL.value()],
    subject: `Beer Game: ${subjects[stage]}`,
    text,
    html,
  });
}

/**
 * Generates a Firebase email-verification link and sends it through Resend,
 * instead of Firebase's built-in sender (which often lands in spam).
 */
async function sendVerificationEmail(
  user: admin.auth.UserRecord,
  variant: "initial" | "resend" | "nudge"
): Promise<boolean> {
  if (!user.email || user.emailVerified) {
    return false;
  }
  const appUrl = APP_BASE_URL.value();
  const link = await admin.auth().generateEmailVerificationLink(user.email, { url: appUrl });

  const copy = {
    initial: {
      subject: "Verify your email for The Beer Game",
      heading: "Please verify your email address",
      paragraphs: [
        "Thanks for applying for instructor access to The Beer Game.",
        "Please confirm your email address by clicking the button below. Your application is reviewed once your email is verified.",
      ],
    },
    resend: {
      subject: "Your Beer Game verification link",
      heading: "Here is your new verification link",
      paragraphs: [
        "You asked for a new link to verify your email address for The Beer Game. Older links no longer work.",
      ],
    },
    nudge: {
      subject: "Reminder: verify your email to finish your Beer Game application",
      heading: "Your instructor application is waiting",
      paragraphs: [
        "You applied for instructor access to The Beer Game, but your email address has not been verified yet, so the application cannot be approved.",
        "The original email may have landed in your spam folder. Please click the button below to verify; it only takes a second.",
      ],
    },
  }[variant];

  const { html, text } = renderEmail({
    heading: copy.heading,
    paragraphs: copy.paragraphs,
    button: { label: "Verify my email", url: link },
    footnote: "If you did not apply for instructor access to The Beer Game, you can ignore this email.",
  });

  const sent = await sendEmail({ to: [user.email], subject: copy.subject, text, html });
  if (sent) {
    const profileRef = db.collection("instructors").doc(user.uid);
    // Only annotate an existing profile; never create a stub profile here.
    if ((await profileRef.get()).exists) {
      await profileRef.update({ verificationEmailSentAt: admin.firestore.FieldValue.serverTimestamp() });
    }
  }
  return sent;
}

async function trySendVerificationEmail(
  user: admin.auth.UserRecord,
  variant: "initial" | "resend" | "nudge"
): Promise<boolean> {
  try {
    return await sendVerificationEmail(user, variant);
  } catch (err) {
    logger.error("Verification email failed", { uid: user.uid, variant, err });
    return false;
  }
}

function isAdminEmailUser(user: admin.auth.UserRecord): boolean {
  const adminEmail = ADMIN_EMAIL.value().trim().toLowerCase();
  // Require a verified email so nobody can claim admin by registering the
  // admin address before the owner does.
  return Boolean(adminEmail) && user.email?.toLowerCase() === adminEmail && user.emailVerified;
}

/**
 * The site owner (verified ADMIN_EMAIL) whose profile is not an approved admin
 * yet is made one. Needed because the owner normally registers through the
 * instructor form before the email is verified, which creates a pending
 * instructor profile with nobody around to approve it.
 */
async function promoteOwnerToAdmin(
  user: admin.auth.UserRecord,
  profileRef: admin.firestore.DocumentReference,
  profile: InstructorDoc
): Promise<boolean> {
  if (!isAdminEmailUser(user)) {
    return false;
  }
  if (profile.role === "admin" && profile.status === "approved") {
    return false;
  }
  await profileRef.set(
    {
      role: "admin",
      status: "approved",
      emailVerified: true,
      reviewedBy: user.uid,
      reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await setAuthClaims(user.uid, "admin", "approved");
  return true;
}

async function setAuthClaims(uid: string, role: UserRole | null, status: InstructorStatus | null) {
  if (!role || !status) {
    await admin.auth().setCustomUserClaims(uid, null);
    return;
  }

  await admin.auth().setCustomUserClaims(uid, {
    role,
    status,
  });
}

async function generateUniqueGameCode(): Promise<string> {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < 20; i += 1) {
    let code = "";
    for (let j = 0; j < 4; j += 1) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const snap = await db.collection("games").doc(code).get();
    if (!snap.exists) {
      return code;
    }
  }
  throw new HttpsError("resource-exhausted", "Could not allocate a unique game code.");
}

export const ensureAdminProfile = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: [ADMIN_EMAIL] },
  async (request) => {
    const uid = requireAuthUid(request);
    const user = await admin.auth().getUser(uid);
    if (!isAdminEmailUser(user)) {
      return { created: false };
    }

    const profileRef = db.collection("instructors").doc(uid);
    const profileSnap = await profileRef.get();
    if (profileSnap.exists) {
      const promoted = await promoteOwnerToAdmin(user, profileRef, profileSnap.data() as InstructorDoc);
      return { created: promoted };
    }

    await profileRef.set({
      email: user.email,
      name: user.displayName ?? "Admin",
      institution: "",
      country: "",
      role: "admin",
      status: "approved",
      reviewedBy: uid,
      reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      sessionsCreatedCount: 0,
      playersJoinedCount: 0,
    });

    await setAuthClaims(uid, "admin", "approved");
    return { created: true };
  }
);

export const submitInstructorApplication = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: [ADMIN_EMAIL, ...EMAIL_SECRETS] },
  async (request) => {
    const uid = requireAuthUid(request);
    await enforceRateLimit(uid, "submitInstructorApplication", 5, 300);
    const name = typeof request.data?.name === "string" ? request.data.name.trim() : "";
    const institution =
      typeof request.data?.institution === "string" ? request.data.institution.trim() : "";
    const country = typeof request.data?.country === "string" ? request.data.country.trim() : "";

    if (!name || !institution || !country) {
      throw new HttpsError("invalid-argument", "name, institution, and country are required.");
    }

    const user = await admin.auth().getUser(uid);
    if (!user.email) {
      throw new HttpsError("failed-precondition", "User email is required.");
    }

    const profileRef = db.collection("instructors").doc(uid);
    const existingSnap = await profileRef.get();
    const existing = existingSnap.exists ? (existingSnap.data() as InstructorDoc) : null;

    if (existing && (existing.status === "approved" || existing.status === "revoked")) {
      // Never let a re-submission reset an approved/revoked account.
      return { status: existing.status, role: existing.role };
    }

    if (existing && existing.status === "pending") {
      // Allow correcting details on a pending application without resetting it.
      await profileRef.set(
        {
          name,
          institution,
          country,
          emailVerified: existing.emailVerified === true || user.emailVerified,
        },
        { merge: true }
      );
      return { status: existing.status, role: existing.role };
    }

    // New application, or re-application after a rejection.
    const isAdmin = isAdminEmailUser(user);
    const role: UserRole = isAdmin ? "admin" : "instructor";
    const status: InstructorStatus = isAdmin ? "approved" : "pending";
    const emailVerified = isAdmin ? true : Boolean(user.emailVerified);

    await profileRef.set(
      {
        email: user.email,
        name,
        institution,
        country,
        role,
        status,
        emailVerified,
        reviewedBy: isAdmin ? uid : null,
        reviewedAt: isAdmin ? admin.firestore.FieldValue.serverTimestamp() : null,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        sessionsCreatedCount: existing?.sessionsCreatedCount ?? 0,
        playersJoinedCount: existing?.playersJoinedCount ?? 0,
      },
      { merge: true }
    );

    await setAuthClaims(uid, role, status);

    let verificationEmailSent = false;
    if (!isAdmin) {
      if (!emailVerified) {
        verificationEmailSent = await trySendVerificationEmail(user, "initial");
      }
      await notifyAdminOfApplication(
        { name, email: user.email, institution, country },
        emailVerified ? "submitted-verified" : "submitted-unverified"
      );
    }

    return { status, role, verificationEmailSent };
  }
);

export const syncEmailVerified = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: [ADMIN_EMAIL, ...EMAIL_SECRETS] },
  async (request) => {
    const uid = requireAuthUid(request);
    // Read the Auth record rather than the ID token: the token's
    // email_verified claim stays stale until the client force-refreshes it.
    const user = await admin.auth().getUser(uid);
    if (!user.emailVerified) {
      return { emailVerified: false };
    }

    const profileRef = db.collection("instructors").doc(uid);
    const profileSnap = await profileRef.get();
    if (!profileSnap.exists) {
      return { emailVerified: true };
    }

    const profile = profileSnap.data() as InstructorDoc;
    if (await promoteOwnerToAdmin(user, profileRef, profile)) {
      return { emailVerified: true };
    }
    if (profile.emailVerified === true) {
      return { emailVerified: true };
    }

    await profileRef.set({ emailVerified: true }, { merge: true });

    if (profile.role === "instructor" && profile.status === "pending") {
      await notifyAdminOfApplication(profile, "verified");
    }

    return { emailVerified: true };
  }
);

/** Applicant asks for a fresh verification link (replaces Firebase's built-in resend). */
export const requestVerificationEmail = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: EMAIL_SECRETS },
  async (request) => {
    const uid = requireAuthUid(request);
    await enforceRateLimit(uid, "requestVerificationEmail", 3, 600);
    const user = await admin.auth().getUser(uid);
    if (user.emailVerified) {
      return { alreadyVerified: true, sent: false };
    }
    const sent = await sendVerificationEmail(user, "resend");
    if (!sent) {
      throw new HttpsError("unavailable", "Email could not be sent right now. Please try again later.");
    }
    return { alreadyVerified: false, sent: true };
  }
);

/** Admin re-sends a verification link to a pending applicant, with a reminder message. */
export const adminNudgeInstructor = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: EMAIL_SECRETS },
  async (request) => {
    const reviewerUid = requireAuthUid(request);
    await requireAdmin(reviewerUid);

    const instructorUid =
      typeof request.data?.instructorUid === "string" ? request.data.instructorUid.trim() : "";
    if (!instructorUid) {
      throw new HttpsError("invalid-argument", "instructorUid is required.");
    }

    const instructorRef = db.collection("instructors").doc(instructorUid);
    const instructorSnap = await instructorRef.get();
    if (!instructorSnap.exists) {
      throw new HttpsError("not-found", "Instructor profile not found.");
    }
    const instructorData = instructorSnap.data() as InstructorDoc;
    if (instructorData.status !== "pending") {
      throw new HttpsError("failed-precondition", "Only pending applicants can be nudged.");
    }

    const lastNudged = instructorData.lastNudgedAt?.toMillis() ?? 0;
    if (Date.now() - lastNudged < NUDGE_COOLDOWN_MS) {
      throw new HttpsError(
        "failed-precondition",
        "This applicant was already nudged in the last 24 hours. Please wait before nudging again."
      );
    }

    const user = await admin.auth().getUser(instructorUid);
    if (user.emailVerified) {
      // Auth is ahead of the profile; fix the profile so they show as approvable.
      await instructorRef.set({ emailVerified: true }, { merge: true });
      return { alreadyVerified: true, sent: false };
    }

    const sent = await sendVerificationEmail(user, "nudge");
    if (!sent) {
      throw new HttpsError("unavailable", "The reminder email could not be sent. Check the function logs.");
    }
    await instructorRef.set(
      {
        lastNudgedAt: admin.firestore.FieldValue.serverTimestamp(),
        nudgeCount: admin.firestore.FieldValue.increment(1),
      },
      { merge: true }
    );
    return { alreadyVerified: false, sent: true };
  }
);

export const adminReviewInstructor = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: EMAIL_SECRETS },
  async (request) => {
    const reviewerUid = requireAuthUid(request);
    await requireAdmin(reviewerUid);

    const instructorUid =
      typeof request.data?.instructorUid === "string" ? request.data.instructorUid.trim() : "";
    const decision = request.data?.decision === "approve" ? "approve" : request.data?.decision;

    if (!instructorUid || (decision !== "approve" && decision !== "reject")) {
      throw new HttpsError("invalid-argument", "Valid instructorUid and decision are required.");
    }

    const instructorRef = db.collection("instructors").doc(instructorUid);
    const instructorSnap = await instructorRef.get();
    if (!instructorSnap.exists) {
      throw new HttpsError("not-found", "Instructor profile not found.");
    }

    const instructorData = instructorSnap.data() as InstructorDoc;
    if (instructorData.role === "admin") {
      throw new HttpsError("failed-precondition", "Admin account cannot be reviewed.");
    }
    if (decision === "approve" && instructorData.emailVerified !== true) {
      // The profile flag can lag behind Auth (the user verified but never
      // returned to the app), so check the Auth record directly.
      let authVerified = false;
      try {
        authVerified = (await admin.auth().getUser(instructorUid)).emailVerified;
      } catch (err) {
        logger.warn("Could not load auth user during review", { instructorUid, err });
      }
      if (!authVerified) {
        throw new HttpsError(
          "failed-precondition",
          "Cannot approve: this instructor has not verified their email address yet."
        );
      }
      await instructorRef.set({ emailVerified: true }, { merge: true });
    }

    const nextStatus: InstructorStatus = decision === "approve" ? "approved" : "rejected";
    await instructorRef.set(
      {
        role: "instructor",
        status: nextStatus,
        reviewedBy: reviewerUid,
        reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    if (decision === "approve") {
      await admin.auth().updateUser(instructorUid, { disabled: false });
      await setAuthClaims(instructorUid, "instructor", "approved");
    } else {
      await setAuthClaims(instructorUid, "instructor", "rejected");
    }

    const appUrl = APP_BASE_URL.value();
    const greeting = instructorData.name ? `Hello ${instructorData.name},` : "Hello,";
    const email =
      decision === "approve"
        ? {
            subject: "Your Beer Game instructor access is approved",
            ...renderEmail({
              heading: "You're approved: welcome to The Beer Game",
              paragraphs: [
                greeting,
                "Your instructor application has been approved. You can now sign in, create sessions and run the game with your students.",
              ],
              button: { label: "Sign in and create a session", url: appUrl },
            }),
          }
        : {
            subject: "Your Beer Game instructor application",
            ...renderEmail({
              heading: "About your instructor application",
              paragraphs: [
                greeting,
                "Thank you for your interest in The Beer Game. Unfortunately, your instructor application was not approved.",
                "If you think this is a mistake, simply reply to this email.",
              ],
            }),
          };
    const emailSent = await trySendEmail({
      to: [instructorData.email],
      subject: email.subject,
      text: email.text,
      html: email.html,
    });

    return { status: nextStatus, emailSent };
  }
);

export const adminRevokeInstructor = onCall(
  { enforceAppCheck: true, maxInstances: 100, secrets: EMAIL_SECRETS },
  async (request) => {
    const reviewerUid = requireAuthUid(request);
    await requireAdmin(reviewerUid);

    const instructorUid =
      typeof request.data?.instructorUid === "string" ? request.data.instructorUid.trim() : "";
    if (!instructorUid) {
      throw new HttpsError("invalid-argument", "instructorUid is required.");
    }

    const instructorRef = db.collection("instructors").doc(instructorUid);
    const instructorSnap = await instructorRef.get();
    if (!instructorSnap.exists) {
      throw new HttpsError("not-found", "Instructor profile not found.");
    }

    const instructorData = instructorSnap.data() as InstructorDoc;
    if (instructorData.role === "admin") {
      throw new HttpsError("failed-precondition", "Admin account cannot be revoked.");
    }

    await instructorRef.set(
      {
        status: "revoked",
        reviewedBy: reviewerUid,
        reviewedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    await admin.auth().updateUser(instructorUid, { disabled: true });
    await setAuthClaims(instructorUid, "instructor", "revoked");

    const revokedEmail = renderEmail({
      heading: "Your instructor access has been revoked",
      paragraphs: [
        "Your instructor access to The Beer Game has been revoked by the administrator.",
        "If you think this is a mistake, simply reply to this email.",
      ],
    });
    const emailSent = await trySendEmail({
      to: [instructorData.email],
      subject: "Beer Game instructor access revoked",
      text: revokedEmail.text,
      html: revokedEmail.html,
    });

    return { status: "revoked", emailSent };
  }
);

export const adminDeleteInstructor = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const reviewerUid = requireAuthUid(request);
  await requireAdmin(reviewerUid);

  const instructorUid =
    typeof request.data?.instructorUid === "string" ? request.data.instructorUid.trim() : "";
  if (!instructorUid) {
    throw new HttpsError("invalid-argument", "instructorUid is required.");
  }

  const instructorRef = db.collection("instructors").doc(instructorUid);
  const instructorSnap = await instructorRef.get();
  if (!instructorSnap.exists) {
    throw new HttpsError("not-found", "Instructor profile not found.");
  }

  const instructorData = instructorSnap.data() as InstructorDoc;
  if (instructorData.role === "admin") {
    throw new HttpsError("failed-precondition", "Admin account cannot be deleted.");
  }
  if (instructorData.status !== "rejected" && instructorData.status !== "revoked") {
    throw new HttpsError(
      "failed-precondition",
      "Only rejected or revoked instructors can be deleted."
    );
  }

  await instructorRef.delete();

  try {
    await admin.auth().deleteUser(instructorUid);
  } catch (err) {
    logger.warn("Failed to delete auth user during instructor delete", {
      uid: instructorUid,
      err,
    });
  }

  return { deleted: true };
});

export const createSession = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const uid = requireAuthUid(request);
  const instructorSnap = await requireApprovedInstructor(uid);
  const instructor = instructorSnap.data() as InstructorDoc;

  const config = sanitizeConfig(request.data?.config as GameConfigInput | undefined);
  const notes = typeof request.data?.notes === "string" ? request.data.notes.trim() : "";

  const code = await generateUniqueGameCode();
  const now = admin.firestore.Timestamp.now();
  const expiresAt = admin.firestore.Timestamp.fromMillis(now.toMillis() + THIRTY_DAYS_MS);

  await db.collection("games").doc(code).set({
    status: "lobby",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt,
    ownerInstructorId: uid,
    ownerInstructorEmail: instructor.email,
    config,
    notes,
    humanJoinCount: 0,
  });

  await instructorSnap.ref.set(
    {
      sessionsCreatedCount: admin.firestore.FieldValue.increment(1),
    },
    { merge: true }
  );

  return { gameCode: code };
});

export const deleteSession = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const uid = requireAuthUid(request);
  const instructorSnap = await requireApprovedInstructor(uid);
  const instructor = instructorSnap.data() as InstructorDoc;

  const gameCode = parseGameCode(request.data?.gameCode);
  const gameRef = db.collection("games").doc(gameCode);
  const gameSnap = await gameRef.get();

  if (!gameSnap.exists) {
    return { deleted: false };
  }

  const gameData = gameSnap.data() as Record<string, unknown>;
  const owner = typeof gameData.ownerInstructorId === "string" ? gameData.ownerInstructorId : null;

  if (instructor.role !== "admin" && owner !== uid) {
    throw new HttpsError("permission-denied", "Cannot delete sessions owned by another instructor.");
  }

  await db.recursiveDelete(gameRef);
  return { deleted: true };
});

export const joinOrResumePlayer = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const callerUid = requireAuthUid(request);
  await enforceRateLimit(callerUid, "joinOrResumePlayer", 10, 60);
  const gameCode = parseGameCode(request.data?.gameCode);
  const rawName = typeof request.data?.name === "string" ? request.data.name : "";
  const name = rawName.trim();
  if (!name) {
    throw new HttpsError("invalid-argument", "name is required.");
  }

  const normalizedName = normalizeName(name);
  if (!normalizedName) {
    throw new HttpsError("invalid-argument", "Invalid player name.");
  }

  const gameRef = db.collection("games").doc(gameCode);
  const playersRef = gameRef.collection("players");
  const nameRef = gameRef.collection("playerNames").doc(normalizedName);

  let payload: Record<string, unknown> | null = null;

  await db.runTransaction(async (tx) => {
    const gameSnap = await tx.get(gameRef);
    if (!gameSnap.exists) {
      throw new HttpsError("not-found", "No game with that ID was found.");
    }

    const gameData = gameSnap.data() as Record<string, unknown>;
    const status = gameData.status as GameStatus;

    if (status === "ended") {
      throw new HttpsError("failed-precondition", "This game has already ended.");
    }

    if (isTimestampExpired(gameData.expiresAt)) {
      throw new HttpsError("failed-precondition", "This game has expired.");
    }

    const nameSnap = await tx.get(nameRef);

    if (nameSnap.exists) {
      if (status === "lobby") {
        throw new HttpsError("already-exists", "NAME_TAKEN");
      }

      const lock = nameSnap.data() as { playerId?: string };
      const playerId = lock.playerId;
      if (!playerId) {
        throw new HttpsError("failed-precondition", "Invalid existing player lock.");
      }

      const playerRef = playersRef.doc(playerId);
      const playerSnap = await tx.get(playerRef);
      if (!playerSnap.exists) {
        throw new HttpsError("failed-precondition", "Existing player could not be resumed.");
      }

      const playerData = playerSnap.data() as Record<string, unknown>;
      const token = newSessionToken();
      const isUnseated = typeof playerData.teamId !== "string";
      tx.update(playerRef, {
        sessionTokenHash: hashToken(token),
        lastHeartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
        // A player the host moved out of a team who signs back in rejoins the
        // waiting list, so the host can seat them again.
        ...(isUnseated && playerData.removedAt ? { removedAt: null, removedBy: null } : {}),
      });

      payload = {
        mode: "reconnected",
        playerId,
        role: playerData.role ?? "pending",
        sessionToken: token,
      };
      return;
    }

    const token = newSessionToken();
    const commonPlayerFields = {
      name,
      normalizedName,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      isRobot: false,
      sessionTokenHash: hashToken(token),
      lastHeartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
      removedAt: null,
      removedBy: null,
    };

    if (status === "lobby") {
      const playerRef = playersRef.doc();
      tx.set(playerRef, {
        ...commonPlayerFields,
        teamId: null,
        role: null,
        teamName: null,
      });
      tx.set(nameRef, {
        playerId: playerRef.id,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      tx.update(gameRef, {
        humanJoinCount: admin.firestore.FieldValue.increment(1),
      });

      const ownerInstructorId = gameData.ownerInstructorId;
      if (typeof ownerInstructorId === "string" && ownerInstructorId.length > 0) {
        tx.set(
          db.collection("instructors").doc(ownerInstructorId),
          {
            playersJoinedCount: admin.firestore.FieldValue.increment(1),
          },
          { merge: true }
        );
      }

      payload = {
        mode: "created",
        playerId: playerRef.id,
        role: "pending",
        sessionToken: token,
      };
      return;
    }

    if (status !== "in_progress") {
      throw new HttpsError("failed-precondition", "Session is not joinable.");
    }

    const teamsSnap = await tx.get(gameRef.collection("teams"));
    let selectedTeam: admin.firestore.QueryDocumentSnapshot | null = null;
    let selectedRole: Role | null = null;

    for (const teamDoc of teamsSnap.docs) {
      const teamData = teamDoc.data() as Record<string, unknown>;
      const rawStages = isRecord(teamData.stages) ? teamData.stages : {};
      const stages = rawStages as Partial<Record<Role, Record<string, unknown>>>;
      const roles: Role[] = ["retailer", "wholesaler", "distributor", "factory"];
      for (const role of roles) {
        if (stages[role]?.isRobot === true) {
          selectedTeam = teamDoc;
          selectedRole = role;
          break;
        }
      }
      if (selectedTeam) {
        break;
      }
    }

    if (!selectedTeam || !selectedRole) {
      // Every seat is taken: put the player on the waiting list. The host sees
      // waiting players and can seat them in a new team.
      const playerRef = playersRef.doc();
      tx.set(playerRef, {
        ...commonPlayerFields,
        teamId: null,
        role: null,
        teamName: null,
      });
      tx.set(nameRef, {
        playerId: playerRef.id,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      tx.update(gameRef, {
        humanJoinCount: admin.firestore.FieldValue.increment(1),
      });
      const waitingOwnerId = gameData.ownerInstructorId;
      if (typeof waitingOwnerId === "string" && waitingOwnerId.length > 0) {
        tx.set(
          db.collection("instructors").doc(waitingOwnerId),
          { playersJoinedCount: admin.firestore.FieldValue.increment(1) },
          { merge: true }
        );
      }
      payload = {
        mode: "waiting",
        playerId: playerRef.id,
        role: "pending",
        sessionToken: token,
      };
      return;
    }

    const teamData = selectedTeam.data() as Record<string, unknown>;
    const humanCount = typeof teamData.humanCount === "number" ? teamData.humanCount : 0;
    const teamName = typeof teamData.name === "string" ? teamData.name : null;

    const playerRef = playersRef.doc();
    tx.set(playerRef, {
      ...commonPlayerFields,
      teamId: selectedTeam.id,
      role: selectedRole,
      teamName,
    });

    tx.set(nameRef, {
      playerId: playerRef.id,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    tx.update(selectedTeam.ref, {
      [`stages.${selectedRole}.playerId`]: playerRef.id,
      [`stages.${selectedRole}.playerName`]: name,
      [`stages.${selectedRole}.isRobot`]: false,
      humanCount: humanCount + 1,
    });

    tx.update(gameRef, {
      humanJoinCount: admin.firestore.FieldValue.increment(1),
    });

    const ownerInstructorId = gameData.ownerInstructorId;
    if (typeof ownerInstructorId === "string" && ownerInstructorId.length > 0) {
      tx.set(
        db.collection("instructors").doc(ownerInstructorId),
        {
          playersJoinedCount: admin.firestore.FieldValue.increment(1),
        },
        { merge: true }
      );
    }

    payload = {
      mode: "created",
      playerId: playerRef.id,
      role: selectedRole,
      sessionToken: token,
    };
  });

  if (!payload) {
    throw new HttpsError("internal", "Failed to join game.");
  }

  return payload;
});

async function validatePlayerToken(params: {
  gameCode: string;
  playerId: string;
  sessionToken: string;
}) {
  const gameRef = db.collection("games").doc(params.gameCode);
  const gameSnap = await gameRef.get();
  if (!gameSnap.exists) {
    throw new HttpsError("not-found", "Game not found.");
  }

  const gameData = gameSnap.data() as Record<string, unknown>;
  if (isTimestampExpired(gameData.expiresAt)) {
    throw new HttpsError("failed-precondition", "Session has expired.");
  }

  const playerRef = gameRef.collection("players").doc(params.playerId);
  const playerSnap = await playerRef.get();
  if (!playerSnap.exists) {
    throw new HttpsError("not-found", "Player not found.");
  }

  const playerData = playerSnap.data() as Record<string, unknown>;
  const storedHash = typeof playerData.sessionTokenHash === "string" ? playerData.sessionTokenHash : "";
  const incomingHash = hashToken(params.sessionToken);

  if (!storedHash || storedHash.length !== incomingHash.length) {
    throw new HttpsError("permission-denied", "Invalid player token.");
  }

  const isValid = crypto.timingSafeEqual(Buffer.from(storedHash), Buffer.from(incomingHash));
  if (!isValid) {
    throw new HttpsError("permission-denied", "Invalid player token.");
  }

  return {
    gameRef,
    gameData,
    playerRef,
    playerData,
  };
}

export const heartbeatPlayer = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const callerUid = requireAuthUid(request);
  await enforceRateLimit(callerUid, "heartbeatPlayer", 60, 60);
  const gameCode = parseGameCode(request.data?.gameCode);
  const playerId = typeof request.data?.playerId === "string" ? request.data.playerId.trim() : "";
  const sessionToken =
    typeof request.data?.sessionToken === "string" ? request.data.sessionToken.trim() : "";

  if (!playerId || !sessionToken) {
    throw new HttpsError("invalid-argument", "playerId and sessionToken are required.");
  }

  const validated = await validatePlayerToken({ gameCode, playerId, sessionToken });
  await validated.playerRef.update({
    lastHeartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return { ok: true, serverTime: Date.now() };
});

export const submitPlayerOrder = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const callerUid = requireAuthUid(request);
  await enforceRateLimit(callerUid, "submitPlayerOrder", 30, 60);
  const gameCode = parseGameCode(request.data?.gameCode);
  const playerId = typeof request.data?.playerId === "string" ? request.data.playerId.trim() : "";
  const sessionToken =
    typeof request.data?.sessionToken === "string" ? request.data.sessionToken.trim() : "";
  const orderRaw = Number(request.data?.order);
  // "advisor": the student let the advisor place this week's order (delegation mode).
  const fromAdvisor = request.data?.source === "advisor";
  const decisionMsRaw = Number(request.data?.decisionMs);
  const decisionMs = Number.isFinite(decisionMsRaw)
    ? Math.min(60 * 60 * 1000, Math.max(0, Math.round(decisionMsRaw)))
    : null;

  if (!playerId || !sessionToken || (!fromAdvisor && !Number.isFinite(orderRaw))) {
    throw new HttpsError("invalid-argument", "playerId, sessionToken, and order are required.");
  }

  const validated = await validatePlayerToken({ gameCode, playerId, sessionToken });
  const gameConfig = isRecord(validated.gameData.config) ? validated.gameData.config : {};
  const ownOrder = Number.isFinite(orderRaw)
    ? Math.min(maxOrderOf(gameConfig.maxOrder), Math.max(0, Math.round(orderRaw)))
    : 0;

  const status = validated.gameData.status as GameStatus;
  if (status !== "in_progress") {
    throw new HttpsError("failed-precondition", "Game is not in progress.");
  }

  const teamId = typeof validated.playerData.teamId === "string" ? validated.playerData.teamId : null;
  const role = typeof validated.playerData.role === "string" ? validated.playerData.role : null;

  if (!teamId || !role) {
    throw new HttpsError("failed-precondition", "Player is not assigned to a role.");
  }

  const teamRef = validated.gameRef.collection("teams").doc(teamId);
  let placed: number | null = null;
  await db.runTransaction(async (tx) => {
    placed = null;
    const teamSnap = await tx.get(teamRef);
    if (!teamSnap.exists) {
      throw new HttpsError("not-found", "Team not found.");
    }

    const teamData = teamSnap.data() as Record<string, unknown>;
    const ordersSubmitted = isRecord(teamData.ordersSubmitted) ? teamData.ordersSubmitted : {};
    const alreadySubmitted = ordersSubmitted[role] === true;
    if (alreadySubmitted) {
      return;
    }

    // The order advisor: recomputed here from the team as stored, so what is
    // recorded never depends on what the browser claims it showed.
    const team = { ...(teamData as unknown as TeamState), id: teamId };
    const cfg = effectiveConfig(gameConfig as unknown as GameConfig, team);
    const mode = advisorModeOf(cfg);
    const stage = team.stages?.[role as Role];
    let order = ownOrder;
    const update: Record<string, unknown> = {};
    if (mode !== "off" && stage && !stage.isRobot) {
      const recommended = adviseOrder(team, role as Role, cfg).order;
      const delegated = mode === "delegate" && fromAdvisor;
      if (delegated) order = recommended;
      const advice: AdviceRecord = {
        recommended,
        choice: mode === "delegate" && !delegated ? "own" : adviceChoiceOf(order, recommended, delegated),
      };
      if (decisionMs !== null) advice.decisionMs = decisionMs;
      update[`pendingAdvice.${role}`] = advice;
    } else if (fromAdvisor) {
      throw new HttpsError("failed-precondition", "The advisor is not available in this game.");
    }

    tx.update(teamRef, {
      ...update,
      [`pendingOrders.${role}`]: order,
      [`ordersSubmitted.${role}`]: true,
    });
    placed = order;

    tx.update(validated.playerRef, {
      lastHeartbeatAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  return { ok: true, order: placed };
});

// ---- practice mode -------------------------------------------------------------
// Anyone (anonymous sign-in) can play a solo practice game in the browser. The
// server only hands out the random seed and, when the player submits a name,
// replays the whole game from the seed and their orders to compute the score,
// so leaderboard entries cannot be faked from the browser.

const PRACTICE_ROLES: Role[] = ["retailer", "wholesaler", "distributor", "factory"];
const PRACTICE_NAME_MAX = 20;
const PRACTICE_RUN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Words that may not appear anywhere in a leaderboard name. */
const BLOCKED_NAME_PARTS = ["fuck", "shit", "cunt", "nigg", "fagg", "whore", "hitler", "nazi", "porn"];
/** Words that may not be a whole word of a leaderboard name. */
const BLOCKED_NAME_WORDS = new Set([
  "fag", "rape", "rapist", "slut", "bitch", "dick", "cock", "pussy", "penis", "ass",
  "asshole", "cum", "sex", "kkk", "retard",
]);

function cleanPracticeName(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new HttpsError("invalid-argument", "Please enter a name.");
  }
  const name = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (name.length < 1 || name.length > PRACTICE_NAME_MAX) {
    throw new HttpsError("invalid-argument", `Names must be 1 to ${PRACTICE_NAME_MAX} characters.`);
  }
  if (!/^[\p{L}\p{N} .'_-]+$/u.test(name)) {
    throw new HttpsError("invalid-argument", "Names may only use letters, numbers, spaces and . ' _ -");
  }
  const flat = name
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t");
  const squashed = flat.replace(/[^\p{L}]/gu, "");
  const words = flat.split(/[^\p{L}]+/u).filter(Boolean);
  if (BLOCKED_NAME_PARTS.some((part) => squashed.includes(part)) || words.some((w) => BLOCKED_NAME_WORDS.has(w))) {
    throw new HttpsError("invalid-argument", "Please choose a different name.");
  }
  return name;
}

export const startPracticeGame = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(uid, "startPracticeGame", 60, 60 * 60);
  const role = request.data?.role;
  if (!PRACTICE_ROLES.includes(role)) {
    throw new HttpsError("invalid-argument", "Choose a role to play.");
  }
  const seed = crypto.randomBytes(4).readUInt32BE(0);
  const ref = db.collection("practiceRuns").doc();
  await ref.set({
    uid,
    role,
    seed,
    submitted: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    createdAtMs: Date.now(),
  });
  return { runId: ref.id, seed, role };
});

export const submitPracticeScore = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const uid = requireAuthUid(request);
  await enforceRateLimit(uid, "submitPracticeScore", 20, 60 * 60);
  const runId = typeof request.data?.runId === "string" ? request.data.runId.trim() : "";
  if (!runId || runId.includes("/")) {
    throw new HttpsError("invalid-argument", "runId is required.");
  }
  const name = cleanPracticeName(request.data?.name);
  const orders = request.data?.orders;
  const ordersProblem = validatePracticeOrders(orders);
  if (ordersProblem) {
    throw new HttpsError("invalid-argument", ordersProblem);
  }

  const runRef = db.collection("practiceRuns").doc(runId);
  const runSnap = await runRef.get();
  if (!runSnap.exists) {
    throw new HttpsError("not-found", "This practice game has expired. Please play a new one.");
  }
  const run = runSnap.data() as { uid?: string; role?: Role; seed?: number; submitted?: boolean };
  if (run.uid !== uid || !run.role || typeof run.seed !== "number") {
    throw new HttpsError("permission-denied", "This practice game belongs to someone else.");
  }
  if (run.submitted) {
    throw new HttpsError("already-exists", "This game is already on the leaderboard.");
  }

  const role = run.role;
  const result = scorePractice(runId, run.seed, role, orders as number[]);
  const scoreRef = db.collection("practiceScores").doc(runId);

  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(runRef);
    if (fresh.data()?.submitted) {
      throw new HttpsError("already-exists", "This game is already on the leaderboard.");
    }
    tx.update(runRef, { submitted: true });
    tx.set(scoreRef, {
      name,
      role,
      score: result.score,
      chainCost: result.chainCost,
      ownCost: result.ownCost,
      benchmarkCost: result.benchmarkCost,
      avatar: avatarOrDefault(request.data?.avatar, runId),
      nWeeks: PRACTICE_WEEKS,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  });

  const scores = db.collection("practiceScores");
  const [better, total] = await Promise.all([
    scores.where("role", "==", role).where("score", ">", result.score).count().get(),
    scores.where("role", "==", role).count().get(),
  ]);

  return {
    ...result,
    rank: better.data().count + 1,
    totalForRole: total.data().count,
  };
});

/**
 * A student finished or skipped the tutorial. Shown to the instructor in the
 * lobby. A finished tutorial is never downgraded to skipped (a student who
 * redoes it and then skips still counts as done).
 */
export const setTutorialStatus = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const callerUid = requireAuthUid(request);
  await enforceRateLimit(callerUid, "setTutorialStatus", 20, 60);
  const gameCode = parseGameCode(request.data?.gameCode);
  const playerId = typeof request.data?.playerId === "string" ? request.data.playerId.trim() : "";
  const sessionToken =
    typeof request.data?.sessionToken === "string" ? request.data.sessionToken.trim() : "";
  const status = request.data?.status;
  if (!playerId || !sessionToken || (status !== "done" && status !== "skipped")) {
    throw new HttpsError("invalid-argument", "playerId, sessionToken and status are required.");
  }

  const validated = await validatePlayerToken({ gameCode, playerId, sessionToken });
  if (status === "skipped" && validated.playerData.tutorial === "done") {
    return { ok: true, status: "done" };
  }
  await validated.playerRef.update({
    tutorial: status,
    tutorialAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true, status };
});

/** A student saved the beer avatar they built. Only fixed options are accepted. */
export const setPlayerAvatar = onCall({ enforceAppCheck: true, maxInstances: 100 }, async (request) => {
  const callerUid = requireAuthUid(request);
  await enforceRateLimit(callerUid, "setPlayerAvatar", 20, 60);
  const gameCode = parseGameCode(request.data?.gameCode);
  const playerId = typeof request.data?.playerId === "string" ? request.data.playerId.trim() : "";
  const sessionToken =
    typeof request.data?.sessionToken === "string" ? request.data.sessionToken.trim() : "";
  const avatar = sanitizeAvatar(request.data?.avatar);
  if (!playerId || !sessionToken || !avatar) {
    throw new HttpsError("invalid-argument", "playerId, sessionToken and a valid avatar are required.");
  }
  const validated = await validatePlayerToken({ gameCode, playerId, sessionToken });
  await validated.playerRef.update({ avatar });
  return { ok: true, avatar };
});

interface BudgetNotificationPayload {
  costAmount?: number;
  budgetAmount?: number;
  alertThresholdExceeded?: number;
  forecastThresholdExceeded?: number;
  budgetDisplayName?: string;
}

export const billingKillSwitch = onMessagePublished(
  "billing-kill-switch",
  async (event) => {
    const projectId = process.env.GCLOUD_PROJECT;
    if (!projectId) {
      logger.error("Kill-switch fired but GCLOUD_PROJECT is unset; aborting.");
      return;
    }

    let payload: BudgetNotificationPayload = {};
    const messageJson = event.data?.message?.json;
    if (messageJson && typeof messageJson === "object") {
      payload = messageJson as BudgetNotificationPayload;
    } else {
      const raw = event.data?.message?.data;
      if (typeof raw === "string") {
        try {
          payload = JSON.parse(Buffer.from(raw, "base64").toString());
        } catch (err) {
          logger.warn("Kill-switch payload was not JSON; treating as forced trigger.", {
            err,
          });
        }
      }
    }

    const cost = Number(payload.costAmount ?? 0);
    const budget = Number(payload.budgetAmount ?? 0);

    // Budget alerts also fire for forecasted spend (forecastThresholdExceeded).
    // Only kill billing once *actual* cost has crossed the budget, otherwise a
    // single forecasting blip could nuke the project.
    if (budget > 0 && cost <= budget) {
      logger.info("Budget alert received but actual cost is within budget.", {
        cost,
        budget,
        budgetDisplayName: payload.budgetDisplayName,
      });
      return;
    }

    const projectName = `projects/${projectId}`;
    const billingClient = new CloudBillingClient();

    const [billingInfo] = await billingClient.getProjectBillingInfo({ name: projectName });
    if (!billingInfo.billingEnabled) {
      logger.info("Billing already disabled for project; nothing to do.", { projectId });
      return;
    }

    await billingClient.updateProjectBillingInfo({
      name: projectName,
      projectBillingInfo: { billingAccountName: "" },
    });

    logger.error("BILLING DISABLED via kill-switch", {
      projectId,
      cost,
      budget,
      budgetDisplayName: payload.budgetDisplayName,
    });
  }
);

export const cleanupOrphanAuthUsers = onSchedule(
  { schedule: "every monday 03:30", timeoutSeconds: 540 },
  async () => {
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const RATE_LIMIT_TTL_MS = 24 * 60 * 60 * 1000;
  const now = Date.now();

  let pageToken: string | undefined;
  let scanned = 0;
  let deletedAuthUsers = 0;

  do {
    const result: admin.auth.ListUsersResult = await admin.auth().listUsers(1000, pageToken);
    for (const user of result.users) {
      scanned += 1;
      const created = user.metadata.creationTime ? Date.parse(user.metadata.creationTime) : 0;
      const age = now - created;
      const isAnonymous = (user.providerData?.length ?? 0) === 0;
      const threshold = isAnonymous ? THIRTY_DAYS_MS : SEVEN_DAYS_MS;
      if (age < threshold) {
        continue;
      }

      const profileSnap = await db.collection("instructors").doc(user.uid).get();
      if (profileSnap.exists) {
        continue;
      }

      try {
        await admin.auth().deleteUser(user.uid);
        deletedAuthUsers += 1;
      } catch (err) {
        logger.warn("Failed to delete orphan auth user", { uid: user.uid, err });
      }
    }
    pageToken = result.pageToken;
  } while (pageToken);

  let deletedRateLimits = 0;
  while (true) {
    const cutoff = now - RATE_LIMIT_TTL_MS;
    const stale = await db
      .collection("rateLimits")
      .where("updatedAt", "<", cutoff)
      .limit(200)
      .get();
    if (stale.empty) {
      break;
    }
    const batch = db.batch();
    stale.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deletedRateLimits += stale.size;
  }

  logger.info("Orphan auth user cleanup complete", {
    scanned,
    deletedAuthUsers,
    deletedRateLimits,
  });
});

export const cleanupExpiredSessions = onSchedule("every monday 03:00", async () => {
  const now = admin.firestore.Timestamp.now();
  let deleted = 0;

  while (true) {
    const snap = await db
      .collection("games")
      .where("expiresAt", "<=", now)
      .limit(20)
      .get();

    if (snap.empty) {
      break;
    }

    for (const docSnap of snap.docs) {
      await db.recursiveDelete(docSnap.ref);
      deleted += 1;
    }
  }

  // Practice runs only matter until the player submits a score.
  let deletedPracticeRuns = 0;
  const practiceCutoff = Date.now() - PRACTICE_RUN_TTL_MS;
  while (true) {
    const stale = await db
      .collection("practiceRuns")
      .where("createdAtMs", "<", practiceCutoff)
      .limit(400)
      .get();
    if (stale.empty) {
      break;
    }
    const batch = db.batch();
    stale.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deletedPracticeRuns += stale.size;
  }

  logger.info("Expired session cleanup complete", { deleted, deletedPracticeRuns });
});
