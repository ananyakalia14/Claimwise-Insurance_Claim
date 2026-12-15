"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const ringSizes = [300, 372, 452, 542, 644, 758, 884, 1000];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Icon({ name, className = "" }: { name: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <use href={`#floo-${name}`} />
    </svg>
  );
}

function getMissingPasswordRules(password: string): string[] {
  const missing: string[] = [];
  if (password.length < 8) missing.push("At least 8 characters");
  if (!/[A-Z]/.test(password)) missing.push("At least 1 uppercase letter (A-Z)");
  if (!/[a-z]/.test(password)) missing.push("At least 1 lowercase letter (a-z)");
  if (!/[0-9]/.test(password)) missing.push("At least 1 number (0-9)");
  if (!/[^A-Za-z0-9]/.test(password)) {
    missing.push("At least 1 special character");
  }
  return missing;
}

export interface ProSignInProps {
  onSignIn?: (credentials: { email: string; password: string }) => void;
}

export const Component = ({ onSignIn }: ProSignInProps) => {
  const router = useRouter();
  const portalRef = useRef<HTMLDivElement>(null);
  const [hovering, setHovering] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPasswordRules, setShowPasswordRules] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const missingRules = getMissingPasswordRules(password);
  const isPasswordValid = missingRules.length === 0;

  useEffect(() => {
    const portal = portalRef.current;
    if (!portal) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    if (reducedMotion) return;

    let frame = 0;
    let px = 0;
    let py = 0;
    let targetX = 0;
    let targetY = 0;

    const handlePointerMove = (event: PointerEvent) => {
      targetX = (event.clientX / window.innerWidth) * 2 - 1;
      targetY = (event.clientY / window.innerHeight) * 2 - 1;
    };

    const animate = () => {
      px += (targetX - px) * 0.05;
      py += (targetY - py) * 0.05;

      portal.style.setProperty("--tx", `${px * -14}px`);
      portal.style.setProperty("--ty", `${py * -10}px`);

      frame = requestAnimationFrame(animate);
    };

    window.addEventListener("pointermove", handlePointerMove);
    frame = requestAnimationFrame(animate);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      cancelAnimationFrame(frame);
    };
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      setError("Email address is required.");
      return;
    }
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setError("Please enter a valid email address (e.g. name@company.com).");
      return;
    }
    if (!password) {
      setShowPasswordRules(true);
      setError("Password is required.");
      return;
    }
    if (!isPasswordValid) {
      setShowPasswordRules(true);
      setError(null);
      return;
    }

    setShowPasswordRules(false);
    setError(null);

    if (onSignIn) {
      onSignIn({ email: trimmedEmail, password });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: trimmedEmail, password }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload.status !== "success") {
        setError(payload.message || "Invalid email or password.");
        return;
      }

      const params = new URLSearchParams(window.location.search);
      const nextPath = params.get("next");
      const target =
        nextPath && nextPath.startsWith("/") && !nextPath.startsWith("//")
          ? nextPath
          : "/dashboard";
      router.push(target);
      router.refresh();
    } catch {
      setError("Unable to reach authentication server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={portalRef}
      className={`floo-signin ${hovering ? "is-hovering" : ""}`}
    >
      {/* SVG icon definitions */}
      <svg className="floo-defs" aria-hidden="true">
        <symbol id="floo-mail" viewBox="0 0 24 24">
          <g
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.5"
          >
            <path d="M10 20H14C17.7712 20 19.6569 20 20.8284 18.8284C22 17.6569 22 15.7712 22 12C22 8.22876 22 6.34315 20.8284 5.17157C19.6569 4 17.7712 4 14 4H10C6.22876 4 4.34315 4 3.17157 5.17157C2 6.34315 2 8.22876 2 12C2 15.7712 2 17.6569 3.17157 18.8284C4.34315 20 6.22876 20 10 20Z" />
            <path d="M6 8L8.1589 9.79908C9.99553 11.3296 10.9139 12.0949 12 12.0949C13.0861 12.0949 14.0045 11.3296 15.8411 9.79908L18 8" />
          </g>
        </symbol>

        <symbol id="floo-lock" viewBox="0 0 24 24">
          <g
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.5"
          >
            <path d="M8 22H16C18.8284 22 20.2426 22 21.1213 21.1213C22 20.2426 22 18.8284 22 16C22 13.1716 22 11.7574 21.1213 10.8787C20.2426 10 18.8284 10 16 10H8C5.17157 10 3.75736 10 2.87868 10.8787C2 11.7574 2 13.1716 2 16C2 18.8284 2 20.2426 2.87868 21.1213C3.75736 22 5.17157 22 8 22Z" />
            <path d="M12 14V18M6 10V8C6 4.68629 8.68629 2 12 2C15.3137 2 18 4.68629 18 8V10" />
          </g>
        </symbol>

        <symbol id="floo-eye" viewBox="0 0 24 24">
          <g
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.5"
          >
            <path d="M12 4C7.81811 4 4.97196 6.49956 3.27489 8.70433C2.42496 9.80853 2 10.3606 2 12C2 13.6394 2.42496 14.1915 3.27489 15.2957C4.97196 17.5004 7.81811 20 12 20C16.1819 20 19.028 17.5004 20.7251 15.2957C21.575 14.1915 22 13.6394 22 12C22 10.3606 21.575 9.80853 20.7251 8.70433C19.028 6.49956 16.1819 4 12 4Z" />
            <path d="M15 12C15 13.6569 13.6569 15 12 15C10.3431 15 9 13.6569 9 12C9 10.3431 10.3431 9 12 9C13.6569 9 15 10.3431 15 12Z" />
          </g>
        </symbol>

        <symbol id="floo-arrow" viewBox="0 0 24 24">
          <path
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
            d="M4 12H20M14 18L20 12L14 6"
          />
        </symbol>
      </svg>

      {/* Background portal */}
      <div className="glow" />

      <svg className="rings" viewBox="0 0 2000 2000" aria-hidden="true">
        <defs>
          <linearGradient
            id="floo-arc-gradient"
            gradientUnits="userSpaceOnUse"
            x1="300"
            y1="300"
            x2="1700"
            y2="1700"
          >
            <stop stopColor="#38BDF8" />
            <stop offset=".5" stopColor="#94A3B8" />
            <stop offset="1" stopColor="#F97316" />
          </linearGradient>
        </defs>

        <circle className="wave" cx="1000" cy="1000" r="300" />
        <circle className="wave wave-b" cx="1000" cy="1000" r="300" />

        {ringSizes.map((radius, index) => {
          const length = 9 + (index % 3) * 5;

          return (
            <React.Fragment key={radius}>
              <circle className="base" cx="1000" cy="1000" r={radius} />
              <circle
                className={`arc ${index % 2 ? "reverse" : ""}`}
                cx="1000"
                cy="1000"
                r={radius}
                pathLength={100}
                strokeDasharray={`${length} ${100 - length}`}
                style={
                  {
                    "--duration": `${38 + index * 12}s`,
                    animationDelay: `${-index * 7.3}s`,
                  } as React.CSSProperties
                }
              />
            </React.Fragment>
          );
        })}
      </svg>

      {/* Header */}
      <header className="top">
        <span />
      </header>

      {/* Sign-in form */}
      <main>
        <form className="col" onSubmit={handleSubmit} noValidate>
          <img
            src="/logoclaimwise.png"
            alt="ClaimWise"
            className="mark rise"
            style={{ width: "180px", height: "auto", maxWidth: "100%" }}
          />

          <h1
            className="rise"
            style={{ fontWeight: 500, fontSize: "1.65rem" }}
          >
            Welcome Back
          </h1>
          <p className="sub rise">Sign in to ClaimWise Operations.</p>

          <label className="field field-active rise">
            <Icon name="mail" className="ic" />
            <input
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              autoComplete="email"
              required
            />
          </label>

          <label className="field rise">
            <Icon name="lock" className="ic" />
            <input
              type={showPassword ? "text" : "password"}
              placeholder="Password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              minLength={8}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              className="eye-btn"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              <Icon name="eye" className="ic" />
            </button>
          </label>

          {showPasswordRules && missingRules.length > 0 && (
            <ul
              className="floo-rules rise"
              role="alert"
              aria-label="Missing password requirements"
            >
              {missingRules.map((rule) => (
                <li key={rule}>✕ Missing: {rule}</li>
              ))}
            </ul>
          )}

          {error && (
            <p className="floo-error" role="alert">
              {error}
            </p>
          )}

          <a
            className="forgot rise"
            href="#forgot"
            onClick={(e) => e.preventDefault()}
          >
            Forgot password?
          </a>

          <button
            className="primary rise"
            type="submit"
            disabled={submitting}
            onPointerEnter={() => setHovering(true)}
            onPointerLeave={() => setHovering(false)}
          >
            {submitting ? "Signing in..." : "Sign in"}
            <Icon name="arrow" />
          </button>
        </form>
      </main>

      {/* Footer */}
      <footer className="foot">
        <span>ClaimWise Insurance Operations</span>
        <nav>
          <a href="#terms" onClick={(e) => e.preventDefault()}>
            Terms
          </a>
          <a href="#privacy" onClick={(e) => e.preventDefault()}>
            Privacy
          </a>
        </nav>
      </footer>
    </div>
  );
};
