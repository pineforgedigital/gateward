import type { Metadata } from "next";
import {
  HelpCenterClient,
  type HelpTopic,
} from "@/components/public/HelpCenterClient";
import {
  MarketingCtaBand,
  MarketingHero,
} from "@/components/public/marketing/MarketingPrimitives";
import { getCurrentSession } from "@/lib/auth/session";
import { CHROME_WEB_STORE_EXTENSION_URL } from "@/lib/config/links";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Help Center | Gateward",
  description:
    "Plain-English answers for clients opening or uploading files, and for account owners setting up 3-tier recovery, team policies, custom domains, and deletion certificates.",
  openGraph: {
    title: "Help Center | Gateward",
    description:
      "Clear guides for both external clients and account owners, with zero jargon required.",
    type: "website",
  },
};

const CLIENT_TOPICS: readonly HelpTopic[] = [
  {
    q: "How do I open a private link someone sent me?",
    a: "Click the link and tap Reveal / Open on the confirmation screen. You do not need to create a Gateward account. Your browser downloads the encrypted pieces and unlocks them right on your screen. If the sender set Delete after viewing, make sure you save the file before closing the tab.",
  },
  {
    q: "Why am I asked for a 6-digit email verification code?",
    a: "When someone sends files via email through Gateward, the email link alone cannot unlock the files. On the opening page, click Send verification code, check your email inbox for the 6-digit code, and enter it once. This protects your files if the email is ever forwarded or scanned.",
  },
  {
    q: "Where do I get the separate passcode?",
    a: "The sender chooses an extra passcode and shares it with you over a different channel, usually a phone call or text message. Be careful when typing it: after 5 incorrect guesses, Gateward permanently locks and deletes the transfer to keep your information safe.",
  },
  {
    q: "How do I upload files into a document checklist?",
    a: "Open the upload link (/u/...) your advisor or firm sent you, with no login needed. Each requested document has its own slot (such as W-2 Statements or Photo ID). Drop your file directly onto the matching slot, fill out any optional intake questions, and click Encrypt & Upload.",
  },
  {
    q: "How do I download multiple files at once as a ZIP?",
    a: "When a transfer, File Request submission, or Client Room contains two or more files, click Download all as ZIP. Your browser decrypts each file and packages the ZIP archive strictly inside your own browser memory. Gateward never unpacks or compresses your files on a server.",
  },
  {
    q: "Can I scan paper forms with my phone instead of using a desktop scanner?",
    a: "Yes. On desktop upload pages and inside Client Rooms, click Scan with phone QR. Point your phone camera at the QR code shown on screen, capture and crop your pages cleanly inside your phone browser, and send them straight into your upload slot without saving unencrypted photos to Gateward.",
  },
  {
    q: "Why did a link stop working or say Deleted / Expired?",
    a: "Gateward automatically deletes every delivery and File Request once its timer runs out (up to 7 days on Free or 30 days on Pro & Team), once a Delete-after-viewing link has been opened, or immediately if the sender hits Burn now. Ask the sender for a fresh link if you still need the file.",
  },
];

const OWNER_TOPICS: readonly HelpTopic[] = [
  {
    q: "How does 3-tier password recovery work if I forget my password?",
    a: "Because Gateward never stores a copy of your unlock keys, losing your password affects encrypted account keys unless you recover properly. Gateward supports three paths: (1) Passkey Reset: if you enrolled a biometric/hardware passkey, reset in one tap while preserving all encrypted Client Folder/transfer labels and inbox keys; (2) Recovery Key Reset: enter the Recovery Key you saved at sign-up to preserve everything; (3) Email Reset (last resort): proves inbox ownership but rotates into fresh encryption keys, which means previously encrypted contact inbox drops and private dashboard labels cannot be recovered.",
  },
  {
    q: "Can I pause a File Request, adjust expiration, or rotate a Client Room PIN?",
    a: "Yes. On active transfers you can extend or shorten expiration (within your plan and organization ceiling) or add views directly in the transfer drawer, or bulk-burn multiple links at once. On File Requests you can pause or resume new intake anytime and clone checklists in one click. Inside Client Rooms you can pause new guest uploads or rotate the access PIN without destroying already-shared files.",
  },
  {
    q: "How does Organization MFA Enforcement work?",
    a: "Organization owners and admins can turn on Require member MFA in Team policy settings. Any team member without an enrolled Passkey or active Authenticator App (TOTP) will see a clear Settings prompt and cannot access shared team folders or team drops until they enroll a factor. Gateward also prevents disabling your last qualifying MFA factor while an org requirement applies.",
  },
  {
    q: "How do Verified Deletion & Sign-Off Receipts work?",
    a: "Every transfer and Client Room keeps a tamper-evident activity chain and issues a signed receipt confirming creation, signed recipient confirmations (if enabled), and permanent deletion. Download any receipt or Auditor Compliance Pack JSON and verify it completely offline in Verification Tools (/verify) or via the gateward CLI.",
  },
  {
    q: "What do Organization Security Rules enforce?",
    a: "Organization owners and admins can require member MFA, require passcodes on every transfer, enforce Delete after viewing, force safe watermark previews, require 6-digit email verification, cap maximum expiration lifetimes (for example 24 hours instead of 7 or 30 days), and restrict email deliveries to approved recipient domains.",
  },
  {
    q: "How do Branded Firm Portals and custom domains work?",
    a: "Upload your firm logo and pick an accent color in Settings or Team settings. You can enable a public directory portal at /p/your-firm listing only the File Requests you mark as portal-listed, or connect your own custom hostname (such as docs.yourfirm.com) after completing DNS TXT verification.",
  },
  {
    q: "What happens when I click Close & burn on a Client Folder?",
    a: "Closing and burning a Client Folder immediately closes the folder and permanently purges every active transfer, open File Request, and Client Room attached to it in one safe, repeatable sweep, while keeping tamper-evident audit records and deletion receipts available for verification.",
  },
  {
    q: "How do I install and connect the Chrome browser extension?",
    a: "Install Gateward: Private File & Secret Share from the Chrome Web Store, open API & Integrations inside your Gateward workspace, create a scoped API key with transfers:write and transfers:read enabled, and paste that gw_live_... token into the extension popup. The extension encrypts right-clicked text and files inside your browser before uploading.",
    cta: {
      label: "Install from Chrome Web Store",
      href: CHROME_WEB_STORE_EXTENSION_URL,
      external: true,
    },
  },
];

export default async function HelpPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[{ label: "Home", href: "/" }, { label: "Help Center" }]}
        eyebrow="Help center"
        title="How can we help?"
        description="Whether a client just sent you a private link or you manage security rules for an entire firm, find step-by-step help without technical jargon."
        primaryCta={{
          href: "#for-clients",
          label: "Help for clients & recipients",
        }}
        secondaryCta={{
          href: "#for-teams",
          label: "Help for account & team owners",
        }}
      />

      <HelpCenterClient
        clientTopics={CLIENT_TOPICS}
        ownerTopics={OWNER_TOPICS}
      />

      <MarketingCtaBand
        title="Need API, webhook, CLI, or Custom Storage technical documentation?"
        description="Head over to Developer Docs for exact HTTP headers, webhook verification code, CLI flags, and compliance pack specs."
        primaryCta={{
          href: "/docs",
          label: "Read Developer Docs",
        }}
        secondaryCta={{
          href: "/contact",
          label: "Contact support",
        }}
        tertiaryCta={{
          href: session ? "/app" : "/signup",
          label: session ? "Open workspace" : "Get started free",
        }}
      />
    </div>
  );
}
