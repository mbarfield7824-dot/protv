import { Link } from 'react-router-dom';
import Header from '../components/Header';
import Footer from '../components/Footer';
import '../styles/InfoPages.css';

export default function Privacy() {
  return (
    <div className="info-page">
      <Header />
      <main className="info-content">
        <section className="info-hero">
          <p className="info-eyebrow">Privacy</p>
          <h1>Your information, explained simply.</h1>
          <p className="info-lead">Effective December 21, 2026. Previously updated November 18, 2026. PROtv uses account and viewing information to provide, measure and improve the streaming experience.</p>
        </section>
        <section className="info-copy">
          <h2>Information we use</h2>
          <p>When you create an account, PROtv uses account details such as your email address and display name. We also store the titles you add to My List and your watch progress (the title, your position and when you last watched), so My List and Continue Watching work across the website and your TVs.</p>
          <h2>Viewing measurement</h2>
          <p>The website and our apps for Roku, Amazon Fire TV, Samsung TVs, iPhone, iPad and Android record:</p>
          <ul>
            <li>when a title or a PROtv LIVE program starts;</li>
            <li>whether it was watched for at least 30 seconds;</li>
            <li>how long it played and whether it finished;</li>
            <li>whether commercials on PROtv LIVE started and finished.</li>
          </ul>
          <p>Pauses, buffering, seeking and playback faster than normal speed do not count toward the 30 seconds.</p>
          <p><strong>Identifiers.</strong> For signed-in viewers, viewing is associated with a protected, pseudonymous account identifier. This keeps a title from being counted twice and keeps PROtv staff out of audience figures. Guests on the website get a random identifier stored in the browser's local storage. Our apps use a random identifier created when the app is installed; on Roku, we use a one-way scrambled form of the identifier Roku assigns to the PROtv channel. These identifiers are not your device's advertising identifier. They are not fingerprints, and they do not identify you across devices.</p>
          <p><strong>Retention.</strong> Individual playback events are kept for up to seven days. Daily totals, which contain counts only, are kept so we can report trends. Temporary rate-limit records use a keyed scramble of the request address, never the raw address.</p>
          <p><strong>Your choices.</strong> On the website, if your browser sends Do Not Track or Global Privacy Control, PROtv records no viewing measurement and Mux viewing analytics are turned off. On Roku, Fire TV and Samsung TVs, if you turn on your TV's "Limit ad tracking" setting, the app records no viewing measurement; it also records none if the setting can't be read. On iPhone, iPad and Android, measurement can't currently be turned off inside the app; uninstalling the app removes its identifier.</p>
          <h2>Mux</h2>
          <p>Mux, our video provider, streams our video and measures playback quality and viewing on the website and in our Fire TV app. Mux stores a random viewer identifier in your browser or app and receives your network address to estimate your country and region. Mux processes this information as our service provider.</p>
          <h2>How it is used</h2>
          <p>We use this information to operate the platform and secure accounts, provide support, improve the viewing experience, and measure our audience. View counts are shared with the creator of a title and with PROtv administrators. They are not unique-person counts or audited audience figures. They are not used to calculate creator payments or revenue shares. We do not sell personal information.</p>
          <h2 id="advertising">Advertising and sponsorship reports</h2>
          <p>PROtv may share aggregated statistics with advertisers and sponsors, such as total views, viewing hours and the number of times a sponsor's commercial played. These reports never include information that identifies you.</p>
          <p>The PROtv website does not show third-party advertising, and no advertising network scripts load on the website. Commercials and sponsor messages on PROtv LIVE are placed by PROtv, not by an advertising network. We do not collect advertising identifiers.</p>
          <h2>PROtv on your TV</h2>
          <p>PROtv's TV apps use the same PROtv account as the website. When you link a TV with an activation code at watchprotv.com/activate, we keep a record of that link. A signed-in TV app stores your sign-in and recent watch progress on the TV itself. Watch progress saved while browsing as a guest stays on that TV and is not sent to PROtv. Uninstalling the app removes what it stored on that TV.</p>
          <h2>Service providers</h2>
          <p>PROtv relies on trusted providers: Google Firebase, for authentication and data storage; Vercel, for hosting; and Mux, for video streaming and playback analytics. These providers process only the information needed to deliver their services.</p>
          <h2>Deleting your account</h2>
          <p>
            You can <Link to="/delete-account">request deletion of your PROtv account</Link> on our website without
            installing an app, or email <a href="mailto:support@watchprotv.com">support@watchprotv.com</a> from your
            account's email address. Deleting your account removes your sign-in account, My List, watch progress
            and history, and the links to your TVs. We keep a record of the request itself (without your email
            address), creator agreements, safety reports still under review, and support emails. Creator
            Portal records are kept in a separate system and reviewed with the request. The{' '}
            <Link to="/delete-account">account deletion page</Link> explains what is deleted and kept in more detail.
          </p>
          <h2>Your choices</h2>
          <p>You can remove titles from My List at any time. For account or privacy questions, contact <a href="mailto:support@watchprotv.com">support@watchprotv.com</a>.</p>
        </section>
      </main>
      <Footer />
    </div>
  );
}
