'use client';

import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import Link from 'next/link';
import {
  Check,
  CheckCheck,
  ChevronDown,
  CircleHelp,
  Compass,
  CreditCard,
  Eye,
  Fingerprint,
  LockKeyhole,
  Menu,
  MessageCircle,
  Pause,
  Play,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  X,
  CircleAlert,
  Coffee,
  MapPin,
  Route,
  ReceiptText,
} from 'lucide-react';
import styles from './landing.module.css';

export function LandingFrame({ children }: { children: ReactNode }) {
  const [paused, setPaused] = useState(false);
  // Preserve bookmarks from before the landing page existed. Informational
  // landing-page anchors never enter the app or create a demo session.
  useEffect(() => {
    const oldViews = ['wallet', 'funding', 'trip', 'scan', 'agent', 'activity', 'permissions'];
    if (oldViews.includes(window.location.hash.slice(1)))
      window.location.replace(`/app${window.location.hash}`);
  }, []);
  return (
    <div className={styles.landing} data-motion={paused ? 'paused' : 'running'}>
      {children}
      <button
        className={styles.motionControl}
        aria-pressed={paused}
        onClick={() => setPaused(!paused)}
        title="Animations also respect your device’s reduced-motion setting"
      >
        {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
        {paused ? 'Resume motion' : 'Pause motion'}
      </button>
    </div>
  );
}

export function LandingHeader() {
  const [open, setOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const links = [
    ['#how-it-works', 'How it works'],
    ['#privacy', 'Your privacy'],
    ['#questions', 'Good to know'],
  ];
  return (
    <header className={styles.header}>
      <a className={styles.skipLink} href="#landing-content">
        Skip to content
      </a>
      <a className={styles.logo} href="/" aria-label="AtlasPay home">
        <span className={styles.logoIcon}>
          <Compass size={24} aria-hidden="true" />
        </span>
        <span>
          atlas<span>pay</span>
          <b>.</b>
        </span>
      </a>
      <nav className={styles.desktopNav} aria-label="Main navigation">
        {links.map(([href, label]) => (
          <a key={href} href={href}>
            {label}
          </a>
        ))}
      </nav>
      <div className={styles.navActions}>
        <Link href="/app" className={styles.navCta}>
          <span className={styles.desktopCta}>Explore the demo</span>
          <span className={styles.compactCta}>Open demo</span>
        </Link>
        <button
          ref={menuButtonRef}
          className={styles.menuButton}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="landing-menu"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>
      <nav
        id="landing-menu"
        className={styles.mobileNav}
        hidden={!open}
        aria-label="Mobile navigation"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setOpen(false);
            menuButtonRef.current?.focus();
          }
        }}
      >
        {links.map(([href, label]) => (
          <a key={href} href={href} onClick={() => setOpen(false)}>
            {label}
          </a>
        ))}
      </nav>
    </header>
  );
}

const steps = [
  {
    label: 'Read the QR',
    icon: ScanLine,
    title: 'Start with a little clarity.',
    text: 'Assess a sample QR before making a decision. The demo recognizes its fictional merchant and blocks a personal-transfer QR.',
  },
  {
    label: 'See the full cost',
    icon: Route,
    title: 'The total deserves the spotlight.',
    text: 'Compare two illustrative routes for the same THB 1,500.00 obligation. Fees are included in the source total, so you can compare like for like.',
  },
  {
    label: 'Make the call',
    icon: Fingerprint,
    title: 'Your review. Your decision.',
    text: 'Check the merchant, amount and total before approving an illustration. In the app, review approval and starting a financial simulation are separate actions.',
  },
  {
    label: 'Follow your money',
    icon: ReceiptText,
    title: 'A clear next step, even when plans change.',
    text: 'Explore a paid, unknown or failed-merchant outcome. PayRescue keeps the original record and shows where synthetic funds remain.',
  },
] as const;
const routes = [
  { name: 'Route A', principal: '44.75', fee: '0.25', total: '45.00' },
  { name: 'Route B', principal: '45.25', fee: '0.50', total: '45.75' },
] as const;
const outcomes = [
  {
    id: 'paid',
    name: 'Payment completes',
    title: 'A receipt, ready to revisit.',
    description:
      'The simulator records THB 1,500.00 as paid. Its receipt keeps the merchant, reviewed total and original payment references together.',
    status: 'Simulated paid',
    icon: CheckCheck,
  },
  {
    id: 'unknown',
    name: 'Funding is uncertain',
    title: 'Pause. Keep the original record.',
    description:
      'The source amount stays reserved. PayRescue records an unknown outcome and the next step. A second payment for this QR is blocked.',
    status: 'Source funds reserved',
    icon: CircleHelp,
  },
  {
    id: 'recovery',
    name: 'Merchant payment fails',
    title: 'The converted funds stay visible.',
    description:
      'THB 1,500.00 remains held under recovery. PayRescue shows the last evidenced location and next action. It does not invent a refund.',
    status: 'Converted THB held',
    icon: CircleAlert,
  },
] as const;

function QrIllustration() {
  return (
    <svg className={styles.qrArt} viewBox="0 0 104 104" aria-hidden="true">
      <rect width="104" height="104" fill="white" rx="8" />
      {[
        [8, 8],
        [68, 8],
        [8, 68],
      ].map(([x, y]) => (
        <g key={`${x}-${y}`}>
          <rect x={x} y={y} width="28" height="28" rx="3" fill="currentColor" />
          <rect x={x + 5} y={y + 5} width="18" height="18" fill="white" />
          <rect x={x + 10} y={y + 10} width="8" height="8" fill="currentColor" />
        </g>
      ))}
      {Array.from({ length: 121 }, (_, i) => {
        const x = 8 + (i % 11) * 8,
          y = 8 + Math.floor(i / 11) * 8;
        return (x < 40 && y < 40) ||
          (x > 60 && y < 40) ||
          (x < 40 && y > 60) ||
          (i * 7 + (i % 3)) % 5 < 2 ? null : (
          <rect key={i} x={x} y={y} width="5" height="5" fill="currentColor" />
        );
      })}
    </svg>
  );
}

export function JourneyWalkthrough() {
  const [step, setStep] = useState(0),
    [kind, setKind] = useState<'merchant' | 'personal'>('merchant'),
    [route, setRoute] = useState(0),
    [consent, setConsent] = useState(false),
    [approved, setApproved] = useState(false),
    [outcome, setOutcome] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = routes[route],
    activeOutcome = outcomes[outcome],
    OutcomeIcon = activeOutcome.icon;
  function changeKind(next: 'merchant' | 'personal') {
    setKind(next);
    setConsent(false);
    setApproved(false);
    setOutcome(0);
  }
  function changeRoute(next: number) {
    setRoute(next);
    setConsent(false);
    setApproved(false);
    setOutcome(0);
  }
  function reset() {
    setStep(0);
    setKind('merchant');
    setRoute(0);
    setConsent(false);
    setApproved(false);
    setOutcome(0);
  }
  function goToStep(next: number) {
    setStep(next);
    requestAnimationFrame(() =>
      document.getElementById('journey-panel')?.focus({ preventScroll: true }),
    );
  }
  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const delta = ['ArrowRight', 'ArrowDown'].includes(event.key)
      ? 1
      : ['ArrowLeft', 'ArrowUp'].includes(event.key)
        ? -1
        : 0;
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? 3 : delta ? (index + delta + 4) % 4 : null;
    if (next !== null) {
      event.preventDefault();
      setStep(next);
      tabRefs.current[next]?.focus();
    }
  }
  return (
    <div className={styles.walkthrough}>
      <div className={styles.walkthroughStory}>
        <div
          className={styles.stepTabs}
          role="tablist"
          aria-label="Explore the payment journey"
          aria-orientation="vertical"
        >
          {steps.map(({ label, icon: Icon }, index) => (
            <button
              key={label}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              id={`journey-tab-${index}`}
              role="tab"
              aria-selected={step === index}
              aria-controls="journey-panel"
              tabIndex={step === index ? 0 : -1}
              onKeyDown={(event) => keyboard(event, index)}
              onClick={() => setStep(index)}
            >
              <span className={styles.stepIcon}>
                <Icon size={20} aria-hidden="true" />
              </span>
              <span>{label}</span>
              <span className={styles.stepIndicator}>
                {step > index && kind === 'merchant' && (index !== 2 || approved) ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <span />
                )}
              </span>
            </button>
          ))}
        </div>
        <div className={styles.stepExplanation}>
          <h3>{steps[step].title}</h3>
          <p>{steps[step].text}</p>
        </div>
        <button className={styles.resetButton} onClick={reset}>
          <RotateCcw size={15} aria-hidden="true" />
          Start the walkthrough again
        </button>
      </div>
      <div className={styles.demoWindow}>
        <div className={styles.windowBar}>
          <span className={styles.windowDots} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>YOUR BANGKOK STORY</span>
          <span className={styles.exampleTag}>Illustration</span>
        </div>
        <div
          className={styles.demoScreen}
          id="journey-panel"
          role="tabpanel"
          aria-labelledby={`journey-tab-${step}`}
          tabIndex={0}
        >
          <div className={styles.screenContent} key={step}>
            {kind === 'personal' && step > 0 && (
              <>
                <div className={styles.screenHeading}>
                  <span className={styles.screenEyebrow}>PERSONAL QR</span>
                  <h3>A boundary before any payment.</h3>
                </div>
                <div className={styles.reviewGate}>
                  <ShieldCheck size={32} />
                  <h4>This sample is blocked.</h4>
                  <p>
                    A personal-transfer QR does not produce a route, approval or payment outcome.
                    Switch back to the fictional merchant to continue.
                  </p>
                </div>
                <button className={styles.demoButton} onClick={() => goToStep(0)}>
                  Choose the merchant sample
                </button>
              </>
            )}
            {step === 0 && (
              <>
                <div className={styles.screenHeading}>
                  <span className={styles.screenEyebrow}>SCAN & PAY</span>
                  <h3>A quick stop at the café.</h3>
                  <p>Try each sample to see what happens.</p>
                </div>
                <div className={styles.segmented} role="group" aria-label="Sample QR type">
                  <button aria-pressed={kind === 'merchant'} onClick={() => changeKind('merchant')}>
                    Merchant QR
                  </button>
                  <button aria-pressed={kind === 'personal'} onClick={() => changeKind('personal')}>
                    Personal QR
                  </button>
                </div>
                <div
                  className={`${styles.scanCard} ${kind === 'personal' ? styles.blockedScan : ''}`}
                >
                  <div className={styles.qrFrame}>
                    <QrIllustration />
                    <span className={styles.scanBeam} />
                  </div>
                  <div>
                    <span className={styles.merchantIcon}>
                      {kind === 'merchant' ? <Coffee size={21} /> : <CreditCard size={21} />}
                    </span>
                    <h4>{kind === 'merchant' ? 'Atlas Demo Café' : 'Personal transfer'}</h4>
                    <p>THB 1,500.00</p>
                    <span className={styles.smallText}>Fictional QR illustration</span>
                  </div>
                </div>
                <div
                  className={`${styles.inlineNotice} ${kind === 'personal' ? styles.amberNotice : ''}`}
                  role="status"
                >
                  {kind === 'merchant' ? <ShieldCheck size={18} /> : <CircleAlert size={18} />}
                  <span>
                    {kind === 'merchant'
                      ? 'Supported fictional merchant. You can explore the routes.'
                      : 'Personal QR blocked. No route or payment approval is created.'}
                  </span>
                </div>
                <button
                  className={styles.demoButton}
                  disabled={kind === 'personal'}
                  onClick={() => goToStep(1)}
                >
                  Compare the illustrative routes
                </button>
              </>
            )}
            {step === 1 && kind === 'merchant' && (
              <>
                <div className={styles.screenHeading}>
                  <span className={styles.screenEyebrow}>ROUTE COMPARISON</span>
                  <h3>One amount. A clearer choice.</h3>
                  <p>Merchant receives THB 1,500.00 in the illustration.</p>
                </div>
                <div
                  className={styles.routeOptions}
                  role="group"
                  aria-label="Illustrative route selection"
                >
                  {routes.map((item, index) => (
                    <button
                      key={item.name}
                      aria-pressed={route === index}
                      onClick={() => changeRoute(index)}
                    >
                      <span className={styles.routeRadio} />
                      <span>
                        <strong>{item.name}</strong>
                        <small>Fee included · {item.fee} USDC</small>
                      </span>
                      <span>
                        <b>{item.total}</b>
                        <small>USDC total</small>
                      </span>
                    </button>
                  ))}
                </div>
                <div className={styles.totalBreakdown}>
                  <div>
                    <span>Source principal</span>
                    <strong>{selected.principal} USDC</strong>
                  </div>
                  <div>
                    <span>Illustrative fee</span>
                    <strong>{selected.fee} USDC</strong>
                  </div>
                  <div>
                    <span>Total source debit</span>
                    <strong>{selected.total} USDC</strong>
                  </div>
                </div>
                <p className={styles.screenNote}>
                  Invented demo prices. These are not live exchange rates or executable quotes.
                </p>
                <button className={styles.demoButton} onClick={() => goToStep(2)}>
                  Review this illustration
                </button>
              </>
            )}
            {step === 2 && kind === 'merchant' && (
              <>
                <div className={styles.screenHeading}>
                  <span className={styles.screenEyebrow}>YOUR REVIEW</span>
                  <h3>You get the final say.</h3>
                  <p>A clear summary before a separate simulation.</p>
                </div>
                <div className={styles.reviewMerchant}>
                  <span className={styles.merchantIcon}>
                    <Coffee size={23} />
                  </span>
                  <div>
                    <strong>Atlas Demo Café</strong>
                    <span>
                      <MapPin size={13} />
                      Bangkok · fictional merchant
                    </span>
                  </div>
                </div>
                <div className={styles.reviewAmount}>
                  THB <strong>1,500.00</strong>
                </div>
                <div className={styles.totalBreakdown}>
                  <div>
                    <span>Chosen illustration</span>
                    <strong>{selected.name}</strong>
                  </div>
                  <div>
                    <span>Fee included</span>
                    <strong>{selected.fee} USDC</strong>
                  </div>
                  <div>
                    <span>Total source debit</span>
                    <strong>{selected.total} USDC</strong>
                  </div>
                </div>
                <label className={styles.reviewConsent}>
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => {
                      setConsent(event.target.checked);
                      setApproved(false);
                    }}
                  />
                  <span>I understand this is an illustration using synthetic funds.</span>
                </label>
                <button
                  className={styles.demoButton}
                  disabled={!consent}
                  onClick={() => {
                    setApproved(true);
                    goToStep(3);
                  }}
                >
                  Approve the illustration
                </button>
              </>
            )}
            {step === 3 && kind === 'merchant' && (
              <>
                <div className={styles.screenHeading}>
                  <span className={styles.screenEyebrow}>PAYMENT & PAYRESCUE</span>
                  <h3>Know what happened next.</h3>
                  <p>Choose an outcome to explore the explanation.</p>
                </div>
                {!approved ? (
                  <>
                    <div className={styles.reviewGate}>
                      <LockKeyhole size={32} />
                      <h4>Your review comes first.</h4>
                      <p>
                        Approve the merchant illustration before exploring its payment outcomes.
                      </p>
                    </div>
                    <button className={styles.demoButton} onClick={() => goToStep(2)}>
                      Go to review
                    </button>
                  </>
                ) : (
                  <>
                    <label className={styles.outcomeLabel} htmlFor="journey-outcome">
                      What happens in this example?
                    </label>
                    <div className={styles.selectWrap}>
                      <select
                        id="journey-outcome"
                        value={outcome}
                        onChange={(event) => setOutcome(Number(event.target.value))}
                      >
                        {outcomes.map((item, index) => (
                          <option key={item.id} value={index}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={16} aria-hidden="true" />
                    </div>
                    <div
                      className={`${styles.outcomeCard} ${outcome > 0 ? styles.recoveryCard : ''}`}
                      key={outcome}
                      role="status"
                    >
                      <span className={styles.outcomeIcon}>
                        <OutcomeIcon size={28} />
                      </span>
                      <span className={styles.outcomeStatus}>{activeOutcome.status}</span>
                      <h4>{activeOutcome.title}</h4>
                      <p>{activeOutcome.description}</p>
                      <span className={styles.outcomeAmount}>
                        {outcome === 2 ? 'THB 1,500.00' : `${selected.total} USDC`}
                        <small>
                          {outcome === 2
                            ? 'under recovery'
                            : outcome === 1
                              ? 'reserved for this illustration'
                              : 'reviewed source total'}
                        </small>
                      </span>
                    </div>
                    <Link href="/app#scan" className={styles.demoButton}>
                      Try the working demo
                    </Link>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <div className={styles.screenFooter}>
          <LockKeyhole size={13} aria-hidden="true" />
          An interactive illustration. No funds move.
        </div>
      </div>
    </div>
  );
}

const conversations = [
  {
    question: 'Am I ready for Bangkok?',
    answer:
      'Start with the travel wallet: Amina has 426.00 synthetic USDC available in the demo. Private readiness is still unverified. Next, assess the fictional merchant QR and review the full illustrative cost.',
    label: 'A little preparation, in plain language.',
  },
  {
    question: 'What if a payment gets stuck?',
    answer:
      'Open the original payment record. In the merchant-failure example, converted THB stays held under recovery. PayRescue shows the evidenced amount, location and next step. It does not assume a refund or start another payment.',
    label: 'Clarity when a payment needs attention.',
  },
  {
    question: 'Can the assistant spend for me?',
    answer:
      'No. The assistant can explain service facts and prepare guidance preferences for you to review. It cannot execute payments, change grants or apply preferences on your behalf.',
    label: 'Helpful guidance. You stay in control.',
  },
];
export function AssistantPreview() {
  const [selected, setSelected] = useState(0);
  return (
    <div className={styles.assistantPreview}>
      <div className={styles.chatTop}>
        <span>
          <Sparkles size={18} />
          Your travel assistant
        </span>
        <span>Example conversation</span>
      </div>
      <div className={styles.chatBody}>
        <div className={styles.chatQuestion} key={`q-${selected}`}>
          <MessageCircle size={17} />
          {conversations[selected].question}
        </div>
        <div className={styles.chatResponse} key={`a-${selected}`} aria-live="polite">
          <span className={styles.chatAvatar}>
            <Compass size={22} />
          </span>
          <div>
            <strong>{conversations[selected].label}</strong>
            <p>{conversations[selected].answer}</p>
          </div>
        </div>
      </div>
      <div
        className={styles.promptChoices}
        role="group"
        aria-label="Preview an assistant explanation"
      >
        {conversations.map((item, index) => (
          <button
            key={item.question}
            aria-pressed={selected === index}
            onClick={() => setSelected(index)}
          >
            {item.question}
          </button>
        ))}
      </div>
      <p className={styles.chatFootnote}>
        Prewritten previews. These buttons don’t make an AI request.
      </p>
    </div>
  );
}

export function PrivacyBoundary() {
  const [showAnswer, setShowAnswer] = useState(false);
  return (
    <div className={styles.privacyDiagram}>
      <div className={styles.privateRecord}>
        <span className={styles.privateIcon}>
          <LockKeyhole size={25} />
        </span>
        <strong>A synthetic private record</strong>
        <div className={styles.maskedFields} aria-hidden="true">
          <span>
            Identity details
            <i />
          </span>
          <span>
            Document details
            <i />
          </span>
          <span>
            Residency details
            <i />
          </span>
        </div>
        <span className={styles.recordCaption}>Kept inside the policy boundary</span>
      </div>
      <div className={styles.policyBoundary}>
        <span className={styles.boundaryLine} />
        <span>
          <ShieldCheck size={22} />
        </span>
        <span className={styles.boundaryLine} />
      </div>
      <div className={styles.answerRecord} data-revealed={showAnswer}>
        <span className={styles.screenEyebrow}>WHAT THE APP CAN RECEIVE</span>
        <div aria-live="polite">
          {showAnswer ? (
            <>
              <span className={styles.booleanAnswer}>
                eligible: <b>true / false</b>
              </span>
              <p>A fixed verdict, predicate booleans and freshness timestamps.</p>
              <span className={styles.answerDisclaimer}>
                Illustrative shape · no live check performed
              </span>
            </>
          ) : (
            <>
              <Eye size={28} />
              <p>A limited answer to a fixed readiness question.</p>
            </>
          )}
        </div>
        <button className={styles.boundaryButton} onClick={() => setShowAnswer(!showAnswer)}>
          {showAnswer ? 'Hide the example answer' : 'Reveal the example answer'}
        </button>
      </div>
    </div>
  );
}
