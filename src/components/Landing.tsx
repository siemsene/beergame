import React, { useState } from "react";
import { BeerMark, BoardIcon, RobotIcon, TeamIcon } from "./LandingIcons";
import { normalizeJoinCode } from "../utils/joinCode";

interface LandingProps {
  version: string;
  onJoin: (code: string) => void;
  onPractice: () => void;
  onInstructor: () => void;
  onRequestAccess: () => void;
}

// In the order the illustration shows them, left to right.
const STAGES = ["Factory", "Distributor", "Wholesaler", "Retailer"];
const CHAIN_ART = "/assets/landing-supply-chain.webp";
const OVERVIEW_VIDEO = "https://youtu.be/XakOIAjvMB4";

const Landing: React.FC<LandingProps> = ({ version, onJoin, onPractice, onInstructor, onRequestAccess }) => {
  const [code, setCode] = useState("");

  return (
    <div className="landing">
      <header className="landing-topbar">
        <div className="landing-brand">
          <BeerMark size={30} />
          <span>Beer Game</span>
        </div>
        <button className="btn-subtle landing-top-request" onClick={onRequestAccess}>
          Request Instructor Access
        </button>
      </header>

      <section className="landing-hero">
        <div className="landing-hero-top">
          <div className="landing-header">
            <p className="landing-eyebrow">A classroom supply chain simulation</p>
            <h1 className="landing-title">The Beer Game</h1>
            <p className="landing-subtitle">
              Four roles, one supply chain, and the same question every week: how much do you order?
              Play live with your class, or try a quick game on your own against robots.
            </p>
          </div>
          <article className="landing-role-card landing-role-card--primary">
            <TeamIcon size={44} />
            <div>
              <h3>Students / Players</h3>
              <p>Type the session code your instructor shows you, then pick a name.</p>
            </div>
            <form
              className="landing-join-form"
              onSubmit={(e) => {
                e.preventDefault();
                onJoin(code);
              }}
            >
              <label className="visually-hidden" htmlFor="landing-join-code">
                Session code (optional here)
              </label>
              <input
                id="landing-join-code"
                className="input join-code-input"
                type="text"
                autoCapitalize="characters"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                placeholder="CODE"
                value={code}
                onChange={(e) => setCode(normalizeJoinCode(e.target.value))}
              />
              <button className="btn-primary landing-btn" type="submit">
                Join Game
              </button>
            </form>
          </article>
        </div>

        <figure className="landing-chain">
          <div className="landing-chain-lane landing-chain-lane--orders" aria-hidden="true">
            <span className="landing-chain-arrowhead">◀</span>
            <span className="landing-chain-line" />
            <span className="landing-chain-lane-label">Orders</span>
          </div>
          <img
            className="landing-chain-art"
            src={CHAIN_ART}
            width={1253}
            height={346}
            alt="Illustration of a beer supply chain: a brewery, a delivery truck, a warehouse with crates and a shop"
          />
          <ol className="landing-chain-stages" aria-label="The four roles in the supply chain">
            {STAGES.map((label) => (
              <li key={label} className="landing-chain-stage">
                {label}
              </li>
            ))}
          </ol>
          <div className="landing-chain-lane landing-chain-lane--beer" aria-hidden="true">
            <span className="landing-chain-lane-label">Beer</span>
            <span className="landing-chain-line" />
            <span className="landing-chain-arrowhead">▶</span>
          </div>
          <figcaption>
            Orders travel up the chain, beer travels down, and both take time to arrive.
          </figcaption>
        </figure>
      </section>

      <div className="landing-role-grid">
        <article className="landing-role-card">
          <RobotIcon size={44} />
          <div>
            <h3>Try it yourself</h3>
            <p>
              Play a practice game against robot partners. No session code or sign-up needed, and
              you can put your name on the leaderboard.
            </p>
          </div>
          <div className="landing-role-action">
            <button className="btn-secondary landing-btn" onClick={onPractice}>
              Play Practice Game
            </button>
          </div>
        </article>

        <article className="landing-role-card">
          <BoardIcon size={44} />
          <div>
            <h3>Instructors / Admin</h3>
            <p>Create a session, follow every team live, and get the charts for your debrief.</p>
            <p className="landing-video-link">
              <a href={OVERVIEW_VIDEO} target="_blank" rel="noopener noreferrer">
                <span aria-hidden="true">▶</span> Watch the 2-minute overview video
                <span className="visually-hidden"> (opens YouTube in a new tab)</span>
              </a>
            </p>
          </div>
          <div className="landing-role-action">
            <button className="btn-secondary landing-btn" onClick={onInstructor}>
              Instructor / Admin
            </button>
          </div>
        </article>
      </div>

      <section className="landing-steps" aria-labelledby="landing-steps-title">
        <h2 id="landing-steps-title">How a game runs</h2>
        <ol>
          <li>
            <strong>Join a team.</strong> Each team is one supply chain with four roles. Robots fill
            any empty seats.
          </li>
          <li>
            <strong>Order every week.</strong> You see what your customer wants and what you have in
            stock, then decide how much to order from your supplier.
          </li>
          <li>
            <strong>Keep costs low.</strong> Stock costs money and unfilled orders cost more. The team
            with the lowest total cost wins.
          </li>
        </ol>
      </section>

      <p className="landing-version text-muted">Version {version}</p>
    </div>
  );
};

export default Landing;
