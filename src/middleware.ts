import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose/jwt/verify';
import { REQUIRE_EMAIL_VERIFICATION } from '@/lib/feature-flags';
import { STAFF_ROLES, AGENT_PORTAL_ROLES, ROLES } from '@/lib/roles';
import { BARE_HOST, CANONICAL_ORIGIN } from '@/lib/site-url';
import { isAiScraper } from '@/lib/ai-scraper-detector';

// Lazy, like lib/auth's copy. Encoding at module scope with the variable
// unset silently produced a key from the literal string "undefined", which
// would verify nothing correctly while looking fine.
let cachedJwtSecret: Uint8Array | null = null;

function jwtSecret(): Uint8Array {
  if (!cachedJwtSecret) {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET environment variable is not set.');
    cachedJwtSecret = new TextEncoder().encode(secret);
  }
  return cachedJwtSecret;
}

// Routes that do NOT require authentication. The home feed ('/') is
// deliberately NOT here — it requires login, unlike /explore, /pricing, and
// public business trust profiles below, which stay reachable pre-signup.
const PUBLIC_PATHS = [
  '/login',
  '/signup',
  '/forgot-username',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/terms',
  '/privacy',
  '/refund-policy',
  '/contact',
  '/about',
  '/explore',
  '/pricing',
  '/legal',
  // Typing a certificate number in by hand. The QR route below covers scans.
  '/verify',
];

// Prefixes that are always public (API auth routes, static assets, etc.)
const PUBLIC_PREFIXES = [
  '/api/auth/',
  '/api/setup',
  '/api/chat',
  '/api/contact', // the /contact page is public — the route itself handles anonymous submitters (userId is nullable)
  '/api/explore/',
  '/api/business/showcase', // Showcase specials and products page is public for visitors
  // The storefront and its profile links. The routes decide who sees what (staff only until Build Studio is live).
  '/api/business/storefront',
  '/api/ads', // AdBanner renders on every page, including public ones for anonymous visitors
  '/api/payfast/notify', // PayFast's server calls this webhook directly — it has no user session cookie
  // Scheduled jobs are called by EventBridge (or Vercel Cron), which carry a
  // Bearer token and no session cookie. Without this the middleware answered
  // them with a 307 to /login, so the scheduler saw a "successful" redirect
  // and the billing sweep and abandoned-signup nudge never actually ran.
  // The routes authenticate themselves against CRON_SECRET and refuse to run
  // at all when it is unset, so they are not open by being listed here.
  '/api/cron/',
  // Jarvis (the owner's assistant) calls with his key and no session cookie;
  // the routes refuse anything without JARVIS_API_KEY, and answer 503 while it is unset.
  '/api/jarvis/',
  // A hired marketer opens their invite link before they have an account, so
  // both the page and the endpoint behind it must be reachable logged out.
  // The token is the credential, and only its hash is stored.
  '/agent-invite/',
  '/api/auth/agent-invite',
  '/api/referral', // signup page resolves ?ref= codes before anyone signs in
  // Certificate checks. A certificate is handed to strangers deciding whether
  // to trust a business — if only account holders could check one, the
  // document would prove nothing to the people it exists to reassure.
  // The trailing slash matters: '/verify' alone would also swallow
  // '/verify-email', which is a different flow with its own rules.
  '/verify/',
  '/api/verify/',
  // A business's customers: the enquiry form, online booking, and the private
  // links in quote and booking emails. Customers have no account; each route
  // rate-limits, checks for bots, honours the business's on/off switches, and
  // the links carry an unguessable token (only its hash is stored).
  '/api/public/',
  '/book/',
  '/q/',
  '/booking/',
  '/_next/',
  '/favicon',
];

// Read-only: public for GET, but still gated for mutations — falls through
// to the normal session/verification checks below for anything other than
// GET. The home feed itself ('/api/home/', '/api/posts') is deliberately
// NOT here — feed content requires login, same as the page.
const PUBLIC_GET_PREFIXES = [
  '/api/tiers', // pricing page must be readable by anonymous visitors deciding whether to sign up
  '/api/site-settings', // homepage hero image/opacity — still used by the public /explore page
];

// Mutating requests to these API prefixes are blocked until the account's
// email is verified — staff accounts (admin/banker/lawyer) are exempt since
// they're provisioned directly, not through the public signup+verify flow.
const VERIFIED_ONLY_PREFIXES = [
  '/api/posts',
  '/api/comments',
  '/api/messages',
  '/api/connections',
  '/api/business/',
  '/api/businesses',
  '/api/media/upload',
  // Applying for a role and publishing a vacancy both put a real person in
  // front of a stranger. An account that has not proved it owns its own email
  // address should not be doing either on a platform whose product is trust.
  '/api/jobs',
  '/api/talent',
  '/api/applications',
  // Business operations (leads, quotes, bookings) email customers in the business's name.
  '/api/ops/',
];
const MUTATING_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

// Liking and commenting are low-stakes social actions, not the kind of
// business-content creation the email-verification gate was meant to guard
// (that's still enforced on POST /api/posts itself, and on business/message/
// connection mutations). Gating them the same way as everything else under
// /api/posts left every unverified account — the majority of real users —
// unable to like or comment, with the request silently rejected client-side.
const VERIFICATION_EXEMPT = new RegExp(`^/api/posts/${UUID}/(like|comments)$`, 'i');
// Choosing a package, and uploading/submitting vetting documents, are part
// of finishing verification itself, not the content creation the gate is
// meant to guard — an unverified business account can now reach the Vetting
// Hub page (see UNVERIFIED_ALLOWED_PREFIXES below), so it must also be able
// to actually use it, or letting the page through would be pointless.
const VERIFICATION_EXEMPT_PATHS = [
  '/api/businesses/packages',
  '/api/businesses/documents',
  '/api/businesses/submit',
  // Crediting the advisor who helped you is part of finishing signup, not
  // content creation. An unverified account can already reach /business/verify
  // and start a R49 payment, so gating only the referral code meant the one
  // path that loses an advisor their commission was the one left blocked.
  '/api/businesses/referral',
];
// A verified business's public trust profile (page + the API it reads from)
// must be viewable without an account — that's the whole point of showing
// a trust score to prospective customers. Owner-management routes like
// /business/dashboard, /business/posts, etc. are plain words, not UUIDs,
// so this only opens the read-only profile paths.
const PUBLIC_BUSINESS_PROFILE = new RegExp(`^/business/${UUID}(/specials)?$`, 'i');
const PUBLIC_BUSINESS_API = new RegExp(`^/api/businesses/${UUID}(/reviews(/${UUID}/helpful)?|/gallery|/view)?$`, 'i');

// A job listing gets pasted into WhatsApp groups and onto LinkedIn. The link
// has to open for someone with no account, and the preview robots those apps
// send have no cookie at all — behind the login redirect every shared job
// would preview as "Sign in". The page and the one read-only lookup behind it
// are public; applying, saving and everything an employer does still are not.
// Only published roles from verified businesses are served to the public (see
// loadJobView), so a draft's address reveals nothing. "applications" is the
// candidate's own tracker and "suggest" the feed's search box, not listings.
const PUBLIC_JOB_PAGE = /^\/jobs\/(?!applications$)[a-z0-9][a-z0-9-]*(\/opengraph-image[a-z0-9-]*)?$/i;
const PUBLIC_JOB_API = /^\/api\/jobs\/(?!suggest$)[a-z0-9][a-z0-9-]*$/i;

// The bare domain is only a forwarder to www today, and one that drops the
// path. If its DNS is ever pointed straight at the app, every page would be
// served on two hosts — two sets of cookies, two addresses for each share
// link. Sending it to www (see lib/site-url) keeps one canonical address,
// path included.

// Pages an unverified account can still reach — everything needed to finish
// verifying (settings to resend/manage the account, onboarding, and the
// Vetting Hub to actually submit business documents) without being able to
// wander into the rest of the app and publish anything. Staff are exempt
// (provisioned directly, not through the public signup+verify flow).
// /business/create explains the email step itself; its server action still
// refuses to save until the address is confirmed.
const UNVERIFIED_ALLOWED_PREFIXES = ['/settings', '/onboarding', '/vetting', '/business/verify', '/business/create'];

// What a quick-signup shopper or job seeker (requiresVerification: false in
// their token) may do before confirming their email: review a business,
// build a talent profile and CV, and apply for jobs. Posting, messaging,
// connecting and every business feature still need a confirmed address.
const BASIC_ACCOUNT_ALLOWED = [
  new RegExp(`^/api/businesses/${UUID}/reviews$`, 'i'),
  new RegExp(`^/api/jobs/${UUID}/apply$`, 'i'),
  new RegExp(`^/api/jobs/${UUID}/save$`, 'i'),
  /^\/api\/talent(\/|$)/,
  /^\/api\/applications(\/|$)/,
];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Block aggressive AI crawlers from scraping private paths and submitting API mutations
  const userAgent = request.headers.get('user-agent');
  if (isAiScraper(userAgent)) {
    if (MUTATING_METHODS.includes(request.method) || pathname.startsWith('/api/') || pathname.startsWith('/dashboard/') || pathname.startsWith('/talent/profile')) {
      return NextResponse.json({ error: 'Automated AI scraping and bot actions are prohibited on VerifiedBizLink.' }, { status: 403 });
    }
  }

  // GET/HEAD only: a redirected POST would be replayed (or dropped) by the
  // caller, and nothing posts to the bare host on purpose.
  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').toLowerCase() === BARE_HOST
  ) {
    return NextResponse.redirect(new URL(pathname + request.nextUrl.search, CANONICAL_ORIGIN), 308);
  }

  // Static files (manifest.json, sw.js, icons, robots.txt, …) must be public:
  // the browser fetches the web-app manifest and service worker WITHOUT
  // cookies, so redirecting them to /login breaks PWA install and SEO.
  // App routes never contain a dot, so this only matches real files.
  if (/\.[a-zA-Z0-9]+$/.test(pathname)) {
    return NextResponse.next();
  }

  // Always allow public paths
  if (
    PUBLIC_PATHS.includes(pathname) ||
    PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    PUBLIC_BUSINESS_PROFILE.test(pathname) ||
    PUBLIC_BUSINESS_API.test(pathname) ||
    PUBLIC_JOB_PAGE.test(pathname) ||
    (request.method === 'GET' && PUBLIC_JOB_API.test(pathname))
  ) {
    return NextResponse.next();
  }

  // Read-only home feed/posts data — public for GET, still gated below for
  // any mutating method.
  if (request.method === 'GET' && PUBLIC_GET_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }

  // Check for session cookie
  const session = request.cookies.get('vbl_session');

  if (!session?.value) {
    const loginUrl = new URL('/login', request.url);
    // Preserve the originally requested URL so we can redirect back after login
    loginUrl.searchParams.set('from', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Decode once and reuse below — every check past this point needs the
  // role/emailVerified claims, and an invalid/expired token means the same
  // thing everywhere: back to login.
  let claims: { role?: string; emailVerified?: boolean; requiresVerification?: boolean };
  try {
    const { payload } = await jwtVerify(session.value, jwtSecret());
    claims = payload as typeof claims;
  } catch {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('from', pathname);
    return NextResponse.redirect(loginUrl);
  }
  const isStaffUser = STAFF_ROLES.includes(claims.role ?? '');

  // Admin area is staff-only so non-staff users never reach the admin UI
  // (API routes also check server-side).
  if (pathname.startsWith('/admin') && !isStaffUser) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  // The sales agent portal is isolated in both directions.
  //
  // Outward: `sales_agent` is not in STAFF_ROLES, so the /admin check above
  // already denies it — agents have zero access to admin features, and any
  // attempt lands them back in their own portal rather than the public feed.
  //
  // Inward: only agents (and admins, for oversight) can open /agent at all.
  const role = claims.role ?? '';
  const isSalesAgent = role === ROLES.SALES_AGENT;

  if (pathname.startsWith('/agent') && !AGENT_PORTAL_ROLES.includes(role)) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  // An agent landing anywhere in the admin area goes to their portal, not the
  // consumer home page — /agent is their home.
  if (isSalesAgent && pathname.startsWith('/admin')) {
    return NextResponse.redirect(new URL('/agent', request.url));
  }

  // An unverified account can browse Settings, Onboarding, and the Vetting
  // Hub — everything needed to finish verifying — but nowhere else in the
  // app, so they can't publish a post, message anyone, or build out a
  // business profile before proving they own the email on file. Page
  // navigation only; the public paths/API prefixes above are unaffected.
  // Strictly false, not merely falsy: tokens issued before this flag existed
  // have no claim at all and keep the full gate.
  const isBasicAccount = claims.requiresVerification === false;

  if (
    REQUIRE_EMAIL_VERIFICATION &&
    !isStaffUser &&
    !claims.emailVerified &&
    !isBasicAccount &&
    !pathname.startsWith('/api') &&
    !UNVERIFIED_ALLOWED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return NextResponse.redirect(new URL('/settings', request.url));
  }

  // Lock creation/write actions behind email verification. Staff accounts
  // are provisioned directly (not through the public signup flow) and are
  // exempt. Reads are never gated — only mutating requests.
  if (
    REQUIRE_EMAIL_VERIFICATION &&
    MUTATING_METHODS.includes(request.method) &&
    VERIFIED_ONLY_PREFIXES.some((prefix) => pathname.startsWith(prefix)) &&
    !VERIFICATION_EXEMPT.test(pathname) &&
    !VERIFICATION_EXEMPT_PATHS.includes(pathname) &&
    !isStaffUser &&
    !claims.emailVerified &&
    !(isBasicAccount && BASIC_ACCOUNT_ALLOWED.some((re) => re.test(pathname)))
  ) {
    return NextResponse.json(
      { error: 'Please verify your email address to unlock this feature.' },
      { status: 403 },
    );
  }

  return NextResponse.next();
}

export const config = {
  // Run on every route except static files
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
