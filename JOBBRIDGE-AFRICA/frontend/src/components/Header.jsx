import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";

const Header = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, logout } = useAuth();
  const [elevated, setElevated] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setElevated(window.scrollY > 40);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, [pathname]);

  // Close mobile menu when route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  const base =
    "fixed top-0 inset-x-0 z-50 transition-all duration-300 backdrop-blur-md";
  const transparent = "bg-charcoal/80";
  const elevatedStyles = elevated ? "shadow-md bg-charcoal/95" : transparent;
  const accountPath = user?.role === "employer"
    ? "/employer-dashboard"
    : user?.role === "job_seeker"
      ? "/profile-view"
      : "/dashboard";
  const handleLogout = async () => {
    setLogoutError("");
    setLoggingOut(true);
    try {
      await logout();
      navigate("/");
    } catch (error) {
      console.error("Logout failed:", error);
      setLogoutError("We couldn't sign you out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <header className={`${base} ${elevatedStyles}`}>
      <div className="mx-auto max-w-7xl px-4 py-2.5 sm:px-6">
        <div className="flex justify-between items-center">
          <NavLink
            to="/"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="JobBridge Africa home"
            className="flex min-w-0 items-center gap-2 md:gap-3"
          >
            <img
              src="/logo.png"
              alt=""
              className="h-10 w-10 shrink-0 md:h-12 md:w-12"
            />
            <span className="text-base font-extrabold uppercase tracking-wide text-primary sm:text-lg lg:text-xl">
              JOBBRIDGE AFRICA
            </span>
          </NavLink>

          {/* Desktop Navigation */}
          <nav className="hidden items-center gap-4 text-sm font-medium text-white xl:flex 2xl:gap-5">
            <NavLink
              to="/"
              className={({ isActive }) =>
                isActive
                  ? "font-semibold border-b-2 border-white pb-1 cursor-pointer"
                  : "hover:text-gray-200 transition cursor-pointer"
              }
            >
              Home
            </NavLink>
            <NavLink
              to="/jobs"
              className={({ isActive }) =>
                isActive
                  ? "font-semibold border-b-2 border-white pb-1 cursor-pointer"
                  : "hover:text-gray-200 transition cursor-pointer"
              }
            >
              Find Jobs
            </NavLink>
            <NavLink
              to="/sdg-impact"
              className={({ isActive }) =>
                isActive ? "font-semibold border-b-2 border-white pb-1" : "hover:text-gray-200 transition"
              }
            >
              Mission
            </NavLink>
            <NavLink
              to="/ai-cv-tool"
              className={({ isActive }) =>
                isActive ? "font-semibold border-b-2 border-white pb-1" : "hover:text-gray-200 transition"
              }
            >
              AI CV Tool
            </NavLink>
            <NavLink
              to="/royal-merchant"
              className={({ isActive }) => isActive ? "font-semibold border-b-2 border-white pb-1" : "hover:text-gray-200 transition"}
            >
              Study support
            </NavLink>
            <NavLink
              to="/employers"
              className={({ isActive }) =>
                isActive
                  ? "font-semibold border-b-2 border-white pb-1 cursor-pointer"
                  : "hover:text-gray-200 transition cursor-pointer"
              }
            >
              For Employers
            </NavLink>
            <NavLink
              to="/about"
              className={({ isActive }) =>
                isActive
                  ? "font-semibold border-b-2 border-white pb-1 cursor-pointer"
                  : "hover:text-gray-200 transition cursor-pointer"
              }
            >
              About
            </NavLink>
            <NavLink
              to="/contact"
              className={({ isActive }) =>
                isActive
                  ? "font-semibold border-b-2 border-white pb-1 cursor-pointer"
                  : "hover:text-gray-200 transition cursor-pointer"
              }
            >
              Contact
            </NavLink>
          </nav>

          {/* Desktop Auth Buttons */}
          <div className="hidden shrink-0 items-center gap-2 xl:flex">
            <NavLink
              to="/pricing"
              className="whitespace-nowrap rounded-lg bg-amber-400 px-3 py-2 text-sm font-semibold text-charcoal transition hover:bg-amber-300"
            >
              Upgrade to Pro
            </NavLink>
            {isAuthenticated ? (
              <>
                <NavLink
                  to="/dashboard"
                  className={({ isActive }) => `whitespace-nowrap rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                    isActive
                      ? "border-amber-300 bg-amber-300 text-charcoal"
                      : "border-amber-300/70 bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  Dashboard
                </NavLink>
                <NavLink to={accountPath} className="whitespace-nowrap rounded-lg bg-white/90 px-3 py-2 text-sm font-semibold text-primary transition hover:bg-white">
                  My account
                </NavLink>
                <button type="button" onClick={handleLogout} disabled={loggingOut} className="whitespace-nowrap rounded-lg bg-white/10 px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/20 disabled:opacity-60">
                  {loggingOut ? "Signing out…" : "Sign out"}
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login" className="whitespace-nowrap rounded-lg bg-white/90 px-3 py-2 text-sm font-semibold text-primary transition hover:bg-white">Login</NavLink>
                <NavLink to="/register" className="whitespace-nowrap rounded-lg bg-terracotta px-3 py-2 text-sm font-semibold text-white transition hover:bg-terracotta-dark">Sign Up</NavLink>
              </>
            )}
          </div>

          {/* Mobile Hamburger Button */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((open) => !open)}
            className="rounded-lg p-2 text-white transition hover:bg-white/10 xl:hidden"
            aria-label="Toggle menu"
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation"
          >
            {mobileMenuOpen ? (
              // Close icon
              <svg
                className="w-6 h-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            ) : (
              // Hamburger icon
              <svg
                className="w-6 h-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h16"
                />
              </svg>
            )}
          </button>
        </div>

        {/* Mobile Menu */}
        <nav
          id="mobile-navigation"
          aria-hidden={!mobileMenuOpen}
          inert={!mobileMenuOpen}
          className={`grid overflow-hidden text-white transition-[grid-template-rows,opacity] duration-300 ease-in-out xl:hidden ${
            mobileMenuOpen
              ? "mt-3 grid-rows-[1fr] border-t border-white/20 opacity-100"
              : "mt-0 grid-rows-[0fr] border-t-0 opacity-0"
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-2 bg-charcoal pb-3 pt-3">
            <NavLink
              to="/"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition cursor-pointer ${
                  isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"
                }`
              }
            >
              Home
            </NavLink>
            <NavLink
              to="/jobs"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition cursor-pointer ${
                  isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"
                }`
              }
            >
              Find Jobs
            </NavLink>
            <NavLink
              to="/sdg-impact"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition ${isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"}`
              }
            >
              Mission (SDG 8)
            </NavLink>
            <NavLink
              to="/ai-cv-tool"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition ${isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"}`
              }
            >
              AI CV Tool
            </NavLink>
            <NavLink to="/royal-merchant" onClick={() => setMobileMenuOpen(false)} className={({ isActive }) => `block rounded px-4 py-2 text-white transition hover:bg-white/10 hover:text-amber-200 ${isActive ? "bg-white/15 font-semibold text-amber-300" : ""}`}>
              Royal Merchant study support
            </NavLink>
            <NavLink
              to="/employers"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition cursor-pointer ${
                  isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"
                }`
              }
            >
              For Employers
            </NavLink>
            <NavLink
              to="/about"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition cursor-pointer ${
                  isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"
                }`
              }
            >
              About
            </NavLink>
            <NavLink
              to="/contact"
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) =>
                `block px-4 py-2 rounded transition cursor-pointer ${
                  isActive ? "bg-white/15 font-semibold text-amber-300" : "text-white hover:bg-white/10 hover:text-amber-200"
                }`
              }
            >
              Contact
            </NavLink>
            <div className="flex flex-col space-y-2 pt-2 border-t border-white/20">
              <NavLink
                to="/pricing"
                onClick={() => setMobileMenuOpen(false)}
                className="px-4 py-2 bg-amber-400 text-charcoal rounded-md hover:bg-amber-300 transition font-bold text-center"
              >
                Upgrade to Pro
              </NavLink>
              {isAuthenticated ? (
                <>
                  <NavLink to="/dashboard" onClick={() => setMobileMenuOpen(false)} className="rounded-md bg-amber-400 px-4 py-2 text-center font-semibold text-charcoal transition hover:bg-amber-300">Dashboard</NavLink>
                  <NavLink to={accountPath} onClick={() => setMobileMenuOpen(false)} className="rounded-md bg-white/90 px-4 py-2 text-center font-semibold text-primary transition hover:bg-white">My account</NavLink>
                  <button type="button" onClick={handleLogout} disabled={loggingOut} className="rounded-md bg-white/10 px-4 py-2 text-center font-semibold text-white transition hover:bg-white/20 disabled:opacity-60">{loggingOut ? "Signing out…" : "Sign out"}</button>
                </>
              ) : (
                <>
                  <NavLink to="/login" onClick={() => setMobileMenuOpen(false)} className="cursor-pointer rounded-md bg-white/90 px-4 py-2 text-center font-semibold text-primary transition hover:bg-white">Login</NavLink>
                  <NavLink to="/register" onClick={() => setMobileMenuOpen(false)} className="cursor-pointer rounded-md bg-terracotta px-4 py-2 text-center font-semibold text-white transition hover:bg-terracotta-dark">Sign Up</NavLink>
                </>
              )}
            </div>
              </div>
            </div>
        </nav>
      </div>
      {logoutError && <p role="alert" className="absolute right-4 top-full mt-2 rounded-lg bg-red-100 px-4 py-2 text-sm text-red-900 shadow">{logoutError}</p>}
    </header>
  );
};

export default Header;
