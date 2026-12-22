import Link from 'next/link';
import {
  Check,
  ChevronDown,
  Compass,
  Fingerprint,
  Globe2,
  MapPin,
  Plane,
  Play,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import {
  AssistantPreview,
  JourneyWalkthrough,
  LandingFrame,
  LandingHeader,
  PrivacyBoundary,
} from './landing-interactions';
import styles from './landing.module.css';

function JourneyIllustration() {
  return (
    <div className={styles.heroScene}>
      <svg
        className={styles.journeyMap}
        viewBox="0 0 620 560"
        role="img"
        aria-labelledby="journey-map-title"
      >
        <title id="journey-map-title">An illustrated journey from Kuala Lumpur to Bangkok</title>
        <defs>
          <pattern id="map-dots" width="13" height="13" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="#8ea6bc" opacity=".36" />
          </pattern>
          <radialGradient id="map-wash">
            <stop offset="0" stopColor="#e5f2fa" />
            <stop offset="1" stopColor="#f5f9fc" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="312" cy="260" r="260" fill="url(#map-wash)" />
        <g fill="none" stroke="#c6d5e2" strokeWidth="1" opacity=".6">
          <circle cx="312" cy="260" r="231" />
          <ellipse cx="312" cy="260" rx="155" ry="231" />
          <ellipse cx="312" cy="260" rx="67" ry="231" />
          <ellipse cx="312" cy="260" rx="231" ry="83" />
          <ellipse cx="312" cy="260" rx="231" ry="166" />
          <path d="M81 260h462M312 29v462" />
        </g>
        <path
          d="M115 132l48-35 52 14 30-36 56 16 41-15 27 25 52 3 41 33-16 24-42 2-17 34-20 18-14 46-23 11-13 45 12 38-10 21-18-26-14-39-23-20-19-51-29-21-8-37-42-7-32-43-30-4ZM370 335l24 4 11 35 27 13 6 22-21 7-31-21-3-28ZM433 267l11 12-4 31-13-2-3-23ZM461 406l34-14 30 13 17 38-24 29-50-9-23-27Z"
          fill="url(#map-dots)"
        />
        <path
          className={styles.mapFlightPath}
          d="M211 387C104 252 231 125 402 170"
          fill="none"
          stroke="#3867e8"
          strokeWidth="2"
          strokeDasharray="5 8"
        />
        <g transform="translate(203 379)">
          <circle cx="8" cy="8" r="15" fill="#2960e8" opacity=".1" />
          <circle cx="8" cy="8" r="5" fill="#2960e8" />
        </g>
        <g transform="translate(394 162)">
          <circle
            className={styles.destinationPulse}
            cx="8"
            cy="8"
            r="17"
            fill="#2960e8"
            opacity=".12"
          />
          <circle cx="8" cy="8" r="5" fill="#2960e8" />
        </g>
        <g className={styles.mapPlane}>
          <circle cx="167" cy="239" r="25" fill="white" stroke="#e2eaf1" />
          <path d="m159 241 18-13-6 19-5-7-7 1Z" fill="#2960e8" />
        </g>
        <text x="134" y="425" fill="#536d88" fontSize="13" letterSpacing="2">
          KUALA LUMPUR
        </text>
        <text x="416" y="169" fill="#536d88" fontSize="13" letterSpacing="2">
          BANGKOK
        </text>
      </svg>
      <div className={styles.heroWallet}>
        <div className={styles.heroWalletTop}>
          <span>
            <Wallet size={17} />
            Travel wallet
          </span>
          <Compass size={24} />
        </div>
        <span className={styles.walletCaption}>Available in the demo</span>
        <div className={styles.walletAmount}>
          426<span>.00</span>
          <small>USDC</small>
        </div>
        <div className={styles.walletDivider} />
        <div className={styles.heroWalletBottom}>
          <span>
            Reserved<strong>24.00 USDC</strong>
          </span>
          <span className={styles.walletChip}>Synthetic funds</span>
        </div>
        <div className={styles.walletOrbit} aria-hidden="true" />
        <div className={styles.walletOrbitTwo} aria-hidden="true" />
      </div>
      <div className={styles.tripTicket}>
        <div>
          <span>YOUR NEXT CHAPTER</span>
          <Plane size={18} />
        </div>
        <h3>Bangkok, here we come.</h3>
        <p>
          <MapPin size={14} />
          Thailand<span>7 days · fictional trip</span>
        </p>
        <div className={styles.ticketRoute}>
          <strong>KUL</strong>
          <span />
          <Plane size={17} />
          <span />
          <strong>BKK</strong>
        </div>
      </div>
      <div className={styles.heroNote}>
        <span>
          <Check size={15} />
        </span>
        <div>
          <strong>You’re in the loop.</strong>
          <small>Review every simulation.</small>
        </div>
      </div>
      <span className={styles.sceneCaption}>A preview of Amina’s fictional travel wallet</span>
    </div>
  );
}

const questions = [
  [
    'Does AtlasPay move real money?',
    'This version is a working simulation. Wallet balances, routes, payment outcomes and receipts are synthetic. You can explore the full journey without connecting a bank or moving real funds.',
  ],
  [
    'What can I actually try?',
    'Enter the demo to explore the wallet, assess a sample QR, compare illustrative costs and review a simulation. Six financial scenarios cover payment completion, blocked QR, policy denial, expiry, uncertain funding and merchant failure.',
  ],
  [
    'Is Privacy Passport ready to use?',
    'The policy is registered and a private map exists on T3 testnet. An agent has been provisioned, while final verified-connection and access acceptance remain pending, so private checks are currently unavailable. This demo does not verify your identity or perform real KYC.',
  ],
  [
    'What does the travel assistant do?',
    'When configured, the Claude-powered assistant explains saved service facts, helps interpret a payment or recovery record, and prepares guidance preferences for your review. It cannot execute payments, change grants or apply preferences for you. The examples on this page are prewritten.',
  ],
  [
    'What if a simulated payment needs attention?',
    'The original payment record stays visible. PayRescue records the last evidenced amount, funds location and next action. An unknown funding outcome keeps source funds reserved; a failed merchant payment can leave converted THB held under recovery. A refund is never assumed.',
  ],
];

export function LandingPage() {
  return (
    <LandingFrame>
      <LandingHeader />
      <main id="landing-content" tabIndex={-1}>
        <section className={styles.hero} aria-labelledby="hero-title">
          <div className={styles.heroCopy}>
            <span className={styles.eyebrow}>
              <span className={styles.eyebrowLine} />
              FOR THE JOURNEY AHEAD
            </span>
            <h1 id="hero-title">
              Go places.
              <br />
              <em>Stay in control.</em>
            </h1>
            <p>
              A travel wallet, clearer payment choices, and a little help along the way. Meet a
              calmer way to explore your next chapter.
            </p>
            <div className={styles.heroActions}>
              <Link href="/app" className={styles.primaryButton}>
                Explore the demo
              </Link>
              <a className={styles.watchButton} href="#how-it-works">
                <span>
                  <Play size={14} fill="currentColor" aria-hidden="true" />
                </span>
                See how it works
              </a>
            </div>
            <div className={styles.heroDisclosure}>
              <ShieldCheck size={16} />
              <span>Interactive demo. Synthetic funds. No bank details needed.</span>
            </div>
          </div>
          <JourneyIllustration />
        </section>
        <div className={styles.journeyStrip} aria-label="What you can explore">
          <span>
            A little more clarity,
            <br />
            <strong>at every stop.</strong>
          </span>
          <div>
            <Wallet size={21} />
            <span>Your travel wallet</span>
          </div>
          <div>
            <ScanLine size={21} />
            <span>Clear QR reviews</span>
          </div>
          <div>
            <Fingerprint size={21} />
            <span>Private readiness</span>
          </div>
          <div>
            <MapPin size={21} />
            <span>Payment recovery</span>
          </div>
        </div>

        <section id="how-it-works" className={styles.howSection} aria-labelledby="how-title">
          <div className={styles.sectionHeader}>
            <span className={styles.eyebrow}>LESS GUESSWORK, STEP BY STEP</span>
            <h2 id="how-title">
              Take a little trip
              <br />
              through AtlasPay.
            </h2>
            <p>
              Imagine you’re in Bangkok and it’s time to pay at a café.
              <br className={styles.desktopBreak} /> Tap through the journey. Try a different
              outcome.
            </p>
          </div>
          <JourneyWalkthrough />
        </section>

        <section id="privacy" className={styles.privacySection} aria-labelledby="privacy-title">
          <div className={styles.privacyCopy}>
            <span className={styles.eyebrow}>
              <Fingerprint size={16} />
              PRIVACY PASSPORT
            </span>
            <h2 id="privacy-title">
              Your details
              <br />
              have boundaries.
            </h2>
            <p>
              Some readiness questions only need a limited answer. Privacy Passport is designed to
              let a narrowly delegated agent check fixed predicates about a synthetic profile, while
              keeping the underlying record private.
            </p>
            <div className={styles.privacyPoints}>
              <span>
                <Check size={17} />
                One fixed purpose and a limited grant
              </span>
              <span>
                <Check size={17} />
                Boolean results with an expiry time
              </span>
              <span>
                <Check size={17} />A data-access grant never authorizes spending
              </span>
            </div>
            <div className={styles.integrationNote}>
              <span>IN DEVELOPMENT</span>
              <p>
                T3 testnet setup exists. Final live verification is pending; private checks remain
                unavailable.
              </p>
            </div>
          </div>
          <PrivacyBoundary />
        </section>

        <section
          id="travel-assistant"
          className={styles.assistantSection}
          aria-labelledby="assistant-title"
        >
          <div className={styles.assistantInner}>
            <div className={styles.assistantCopy}>
              <span className={styles.eyebrow}>
                <Sparkles size={16} />A LITTLE HELP ALONG THE WAY
              </span>
              <h2 id="assistant-title">
                A travel companion.
                <br />
                <em>You call the shots.</em>
              </h2>
              <p>
                Get help understanding your wallet, reviewing a payment or finding the next step in
                a recovery case. The assistant works with saved service facts and leaves decisions
                with you.
              </p>
              <Link href="/app#agent" className={styles.lightButton}>
                Meet the travel assistant
              </Link>
              <span className={styles.assistantAside}>
                Claude-powered when configured. No payment authority.
              </span>
            </div>
            <AssistantPreview />
          </div>
        </section>

        <section id="questions" className={styles.faqSection} aria-labelledby="faq-title">
          <div>
            <span className={styles.eyebrow}>BEFORE YOU GO</span>
            <h2 id="faq-title">
              Good questions.
              <br />
              Clear answers.
            </h2>
            <p>A little context for your first trip through the demo.</p>
          </div>
          <div className={styles.faqList}>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>
                  {question}
                  <ChevronDown size={19} aria-hidden="true" />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section className={styles.finalCta} aria-labelledby="cta-title">
          <div className={styles.ctaGlobe} aria-hidden="true">
            <Globe2 strokeWidth={0.5} />
          </div>
          <span className={styles.eyebrow}>YOUR NEXT CHAPTER STARTS HERE</span>
          <h2 id="cta-title">
            A little less worry.
            <br />
            <em>A lot more world.</em>
          </h2>
          <p>Get to know AtlasPay with Amina’s fictional Bangkok trip.</p>
          <Link href="/app" className={styles.primaryButton}>
            Take the demo for a spin
          </Link>
          <span className={styles.ctaNote}>No sign-up. No real funds. Just room to explore.</span>
        </section>
      </main>
      <footer className={styles.footer}>
        <a href="/" className={styles.logo} aria-label="AtlasPay home">
          <span className={styles.logoIcon}>
            <Compass size={22} />
          </span>
          <span>
            atlas<span>pay</span>
            <b>.</b>
          </span>
        </a>
        <p>Your money, ready for the journey.</p>
        <nav aria-label="Footer navigation">
          <a href="#how-it-works">How it works</a>
          <a href="#privacy">Privacy Passport</a>
          <Link href="/app">Open demo</Link>
        </nav>
        <div className={styles.footerBottom}>
          <span>AtlasPay · A travel wallet concept</span>
          <span>Simulation only. No real payments or verified identity.</span>
        </div>
      </footer>
    </LandingFrame>
  );
}
