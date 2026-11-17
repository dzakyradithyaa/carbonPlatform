import { useEffect, useState } from "react";
import {
  ArrowRight,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Trees,
} from "lucide-react";
import { api, post } from "../api";
import { ErrorNote } from "./UI";

const LOGIN_IMAGE =
  "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1800&q=88";
const WELCOME_TEXT = "Selamat datang";

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const [typedLength, setTypedLength] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    api("/health")
      .then((health: any) => setDemo(health.demo_mode === true))
      .catch(() =>
        setError(
          "Layanan belum terhubung. Pastikan server PRIME SteP berjalan."
        )
      );
  }, []);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;

    if (!isDeleting) {
      if (typedLength < WELCOME_TEXT.length) {
        timeout = setTimeout(
          () => setTypedLength((current) => current + 1),
          85
        );
      } else {
        timeout = setTimeout(() => setIsDeleting(true), 1600);
      }
    } else if (typedLength > 0) {
      timeout = setTimeout(() => setTypedLength((current) => current - 1), 38);
    } else {
      timeout = setTimeout(() => setIsDeleting(false), 500);
    }

    return () => clearTimeout(timeout);
  }, [typedLength, isDeleting]);

  const visibleText = WELCOME_TEXT.slice(0, typedLength);

  async function login(demoMode = false) {
    setBusy(true);
    setError("");
    try {
      await post("/auth/login", {
        email: demoMode ? "demo@primestep.local" : email,
        password: demoMode ? "PrimeStep2026!" : password,
      });
      onLogin();
    } catch (e: any) {
      setError(
        e.message || "Tidak dapat masuk. Periksa kembali kredensial Anda."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-panel-inner">
          <div
            className="auth-brand-group"
            aria-label="PRIME SteP dan Universitas Gadjah Mada"
          >
            <a
              className="auth-brand-logo auth-brand-logo-prime"
              href="/"
              aria-label="PRIME SteP"
            >
              <img src="/Logo-Primestep.png" alt="Logo PRIME SteP" />
            </a>
            <span className="auth-brand-divider" aria-hidden="true" />
            <div
              className="auth-brand-logo auth-brand-logo-ugm"
              aria-label="Universitas Gadjah Mada"
            >
              <img src="/ugm%20logo.png" alt="Logo Universitas Gadjah Mada" />
            </div>
          </div>

          <div className="auth-content">
            <div className="auth-kicker">
              Platform Estimasi dan Validasi Serapan Karbon Pohon Berbasis
              Penginderaan Jauh
            </div>
            <h1 id="auth-title" aria-label={WELCOME_TEXT}>
              <span aria-hidden="true">{visibleText.slice(0, 14)}</span>
              {typedLength <= 14 && (
                <span className="auth-typing-caret" aria-hidden="true" />
              )}
              <br />
              <span aria-hidden="true">
                {visibleText.length > 15 ? visibleText.slice(15) : ""}
              </span>
              {typedLength > 14 && (
                <span className="auth-typing-caret" aria-hidden="true" />
              )}
            </h1>
            <p className="auth-description">
              Masuk untuk melanjutkan pemantauan kawasan, pengelolaan inventaris
              pohon, dan analisis karbon Anda.
            </p>

            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault();
                login();
              }}
            >
              <label className="auth-field">
                <span>Alamat email</span>
                <span className="auth-input-wrap">
                  <Mail size={18} />
                  <input
                    type="email"
                    autoComplete="username"
                    required
                    placeholder="nama@institusi.ac.id"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </span>
              </label>
              <label className="auth-field">
                <span>Kata sandi</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={18} />
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    placeholder="Masukkan kata sandi"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </span>
              </label>

              {error && (
                <div className="auth-error">
                  <ErrorNote message={error} />
                </div>
              )}
              <button className="auth-submit" type="submit" disabled={busy}>
                {busy ? (
                  "Menghubungkan…"
                ) : (
                  <>
                    Masuk ke ruang kerja <ArrowRight size={18} />
                  </>
                )}
              </button>
            </form>

            {demo && (
              <div className="auth-demo">
                <div className="auth-or">
                  <span /> atau <span />
                </div>
                <button
                  type="button"
                  className="auth-demo-button"
                  disabled={busy}
                  onClick={() => login(true)}
                >
                  Buka ruang demonstrasi
                </button>
                <p>
                  Jelajahi aplikasi menggunakan data sintetis yang ditandai
                  sebagai data demo.
                </p>
              </div>
            )}
          </div>

          <div className="auth-footer">
            <span>
              <ShieldCheck size={15} /> Akses terbatas untuk tim penelitian
            </span>
            <span>PRIME SteP · 2026</span>
          </div>
        </div>
      </section>

      <aside
        className="auth-visual"
        aria-label="Ekosistem hutan dan pemantauan pohon"
      >
        <img
          src={LOGIN_IMAGE}
          alt="Hutan tropis dengan pepohonan tinggi dan cahaya alami"
        />
        <div className="auth-visual-shade" />
        <div className="auth-visual-content">
          <div className="auth-visual-tag">INTEGRATED TREE INTELLIGENCE</div>
          <h2>
            Data yang terhubung.
            <br />
            Keputusan yang terukur.
          </h2>
          <p>
            Satu platform untuk mengelola pengamatan lapangan, visualisasi LiDAR
            3D, dan estimasi karbon dalam satu alur kerja.
          </p>
        </div>
        <div className="auth-image-caption">
          FIELD DATA · SPATIAL INSIGHT · CARBON ANALYSIS
        </div>
      </aside>

      {busy && (
        <div
          className="auth-loading-overlay"
          role="status"
          aria-live="polite"
          aria-label="Sedang memverifikasi akses"
        >
          <div className="auth-loading-card">
            <img
              src="/Logo-Primestep.png"
              alt="PRIME SteP"
              className="auth-loading-logo"
            />

            <div className="auth-loading-spinner" />

            <strong>Memverifikasi akses</strong>

            <p>
              Menghubungkan akun Anda ke ruang kerja PRIME SteP. Mohon tunggu
              sebentar.
            </p>

            <div className="auth-loading-progress">
              <span />
            </div>

            <small>SECURE AUTHENTICATION · PRIME SteP</small>
          </div>
        </div>
      )}
    </main>
  );
}
