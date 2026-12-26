import { useEffect, useState } from 'preact/hooks';
import { loadBusinessInfo } from '../api.js';
import { Spinner } from '../ui.jsx';

// Terms, privacy, refunds and contact. Readable before sign-in. Business details come from Admin.
export const LEGAL_PAGES = [
  { id: 'terms', label: 'Terms' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'refunds', label: 'Refunds' },
  { id: 'contact', label: 'Contact' },
];

export function Legal({ page, onBack }) {
  const [b, setB] = useState(null);
  useEffect(() => { loadBusinessInfo().then(setB).catch(() => setB({})); window.scrollTo?.(0, 0); }, [page]);
  if (!b) return <Spinner />;
  const name = b.business_name || 'CAIE Cracker';
  const email = b.contact_email || '';
  const mail = email ? <a href={`mailto:${email}`}>{email}</a> : 'the contact page';
  return (
    <div class="screen legal">
      <nav class="legal-nav">
        {onBack && <button class="link-btn" onClick={onBack}>← Back</button>}
        {LEGAL_PAGES.map((p) => <a class={`chip ${page === p.id ? 'on' : ''}`} href={`#/${p.id}`}>{p.label}</a>)}
      </nav>
      {page === 'terms' && <Terms name={name} mail={mail} />}
      {page === 'privacy' && <Privacy name={name} mail={mail} />}
      {page === 'refunds' && <Refunds name={name} mail={mail} />}
      {page === 'contact' && <Contact b={b} name={name} email={email} />}
      <p class="muted tiny">Last updated {b.legal_updated || ''}.</p>
    </div>
  );
}

function Terms({ name, mail }) {
  return (
    <article class="card legal-body">
      <h2>Terms of use</h2>
      <p>These terms cover your use of the CAIE Cracker app and website, run by {name}. By making an account you agree to them.</p>
      <h3>Who can use it</h3>
      <p>CAIE Cracker is for students preparing for Cambridge O Level and A Level exams. You must be at least 13. If you are under 18, please use it with the knowledge of a parent or guardian, who should read these terms with you.</p>
      <h3>Your account</h3>
      <p>Keep your password private and tell us at {mail} if you think someone else has used your account. One account is for one person. We may suspend accounts that cheat the credit system, share paid access or misuse the app.</p>
      <h3>Credits</h3>
      <p>Credits pay for extras such as AI marking. You can earn them for free or buy them. Credits have no cash value, can't be swapped for money or moved to another account, and don't expire while your account is open. Free credits are limited per month and in total, and the limits can change.</p>
      <h3>AI marking</h3>
      <p>AI marking compares your answer with the official mark scheme. It can make mistakes, so treat it as guidance, not as your exam result. Anything you write or photograph is treated as your answer only; trying to trick the marker can lead to your account being suspended.</p>
      <h3>Past papers</h3>
      <p>Past paper questions and mark schemes belong to Cambridge University Press &amp; Assessment. CAIE Cracker is not part of or endorsed by Cambridge. Use the content only for your own study, and don't copy, download in bulk or share it.</p>
      <h3>Fair use</h3>
      <p>Don't try to break, overload, copy or scrape the app, and don't use it to harm others. Only fixed messages and emojis can be sent to other students.</p>
      <h3>Changes and ending</h3>
      <p>We may change the app or these terms. If a change matters, we'll tell you in the app before it applies. You can delete your account at any time from Me (Delete my account at the bottom), or by writing to {mail}.</p>
      <h3>Liability</h3>
      <p>We work hard to keep the app accurate and available, but we can't promise it will always be error-free. Nothing in these terms takes away rights you have by law.</p>
    </article>
  );
}

function Privacy({ name, mail }) {
  return (
    <article class="card legal-body">
      <h2>Privacy</h2>
      <p>{name} runs CAIE Cracker. This page explains what we keep about you and why. We keep as little as we need, and we never sell your data or show you third-party ads.</p>
      <h3>What we keep</h3>
      <ul>
        <li><b>Account:</b> your email address, the name you choose and your password (stored scrambled, so we can't read it).</li>
        <li><b>Study:</b> your level, subjects, goal, answers, marks, streak and credits, so the app can track your progress and weak topics.</li>
        <li><b>Username and age range:</b> the username you pick, which other students can see, and your age range (not your birth date), which only you see. Your age range and school year set safer defaults for students under 16.</li>
        <li><b>Device time zone:</b> to count your streak on your own day and to show roughly which country students come from.</li>
        <li><b>Payments:</b> what you bought and when. Card and bank details are handled by Stripe or Safepay and never reach us.</li>
      </ul>
      <h3>AI marking and photos</h3>
      <p>When you ask for an AI check, your answer (typed or photographed) and the question are sent to an AI model through OpenRouter to be marked. We keep the typed answer and the result with your progress. Photos are used only for that check and aren't saved by us.</p>
      <h3>Help and support</h3>
      <p>When you write to support, an AI help assistant usually answers first. Your words are sent to an AI model through OpenRouter with emails, phone numbers, links, card and ID numbers removed, and without your name or account. If a message suggests someone may be in danger, we show helplines straight away and a person on our team reads it. Only you and our team can read your conversations. We delete them 90 days after they close, or after a year when they are about a payment, an account, privacy, a legal matter or someone's safety. We keep a record of what was done (not what was said) after that.</p>
      <h3>Who helps us run the app</h3>
      <ul>
        <li><b>Supabase:</b> stores accounts and progress.</li>
        <li><b>GitHub Pages:</b> serves the website.</li>
        <li><b>OpenRouter and the AI model provider:</b> AI marking and the help assistant.</li>
        <li><b>Stripe and Safepay:</b> payments.</li>
        <li><b>OpenStreetMap:</b> map pictures in the admin area only.</li>
      </ul>
      <h3>Students under 18</h3>
      <p>Many of our students are teenagers, so privacy is on by default. Your city and Discord name are hidden unless you choose to show them to friends, and they are always hidden if you are under 16. Students can't send each other free-text messages. Practice bots in the app are always labelled as bots, including the ones that fill weekly leaderboard groups, and they never count toward rewards. If you are under 16, check with a parent before you sign up, and don't use your real name or school as your username.</p>
      <h3>How long we keep it</h3>
      <p>We keep your data while your account is open. If you delete your account, we delete your data within 30 days, apart from payment records the law asks us to keep.</p>
      <p>If you apply as a teacher, the proof you upload (a school letter and an ID) is deleted as soon as we decide, and never kept longer than 30 days. If we haven't decided by then, we delete it anyway and you can apply again.</p>
      <h3>Your rights</h3>
      <p>You can ask for a copy of your data, ask us to correct it, or ask us to delete it by writing to {mail}. If you are unhappy with how we handle your data, you can also complain to your local data protection authority.</p>
    </article>
  );
}

function Refunds({ name, mail }) {
  return (
    <article class="card legal-body">
      <h2>Refunds and cancelling</h2>
      <h3>Credit packs and passes</h3>
      <p>A pack or monthly pass is a one-off payment. It never renews by itself. If you change your mind, write to {mail} within 14 days of buying. We refund the price in full if you haven't used any of its credits, and the unused share if you have.</p>
      <h3>Monthly plans</h3>
      <p>A monthly plan renews each month until you cancel, and you get an email reminder before each renewal. Cancel any time from the Store with "Manage plan": you keep your plan until the end of the month you've paid for, and you won't be charged again.</p>
      <h3>AI checks that fail</h3>
      <p>If an AI check doesn't work, or your photo can't be read, its credits go back to you straight away.</p>
      <h3>Problems with a payment</h3>
      <p>If you were charged twice or something looks wrong, write to {mail} with the date and amount and we'll put it right. Refunds go back to the card, bank account or wallet you paid with, usually within 5 to 10 working days. {name} handles payments in Pakistan through Safepay and elsewhere through Stripe.</p>
    </article>
  );
}

function Contact({ b, name, email }) {
  return (
    <article class="card legal-body">
      <h2>Contact</h2>
      <p>Questions, problems or ideas? We'd like to hear from you. If you have an account, sign in and open <a href="#/help">Help and support</a>.</p>
      {email ? <p><b>Email:</b> <a href={`mailto:${email}`}>{email}</a></p> : <p class="muted">The contact email is being set up.</p>}
      {b.business_address && <p><b>Address:</b> {b.business_address}</p>}
      <p class="muted small">{name}. We usually reply within two working days.</p>
    </article>
  );
}
