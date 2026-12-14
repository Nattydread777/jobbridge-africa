import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import heroImg from "../assets/hero.jpg";
import locations from "../data/jobLocations";
import api from "../services/api";
import { getJobPath } from "../utils/jobUrl";

const Home = () => {
  const [searchTerm, setSearchTerm] = useState("");
  const [country, setCountry] = useState("");
  const [city, setCity] = useState("");
  const [workplaceType, setWorkplaceType] = useState("");
  const [jobType, setJobType] = useState("All");
  const [currentSlide, setCurrentSlide] = useState(0);
  const [jobCount, setJobCount] = useState(null);
  const [isLoadingJobSummary, setIsLoadingJobSummary] = useState(true);
  const [jobSummaryError, setJobSummaryError] = useState("");
  const [featuredEmployers, setFeaturedEmployers] = useState([]);
  const [featuredEmployerTotal, setFeaturedEmployerTotal] = useState(0);
  const [featuredEmployerError, setFeaturedEmployerError] = useState("");
  const [isLoadingFeaturedEmployers, setIsLoadingFeaturedEmployers] = useState(true);
  const [showAllEmployers, setShowAllEmployers] = useState(false);
  const [isLoadingAllEmployers, setIsLoadingAllEmployers] = useState(false);
  const [sampleJob, setSampleJob] = useState(null);
  const [isPaused, setIsPaused] = useState(false);
  const navigate = useNavigate();
  const slides = 2; // Total number of hero slides

  useEffect(() => {
    let active = true;
    api.get("/jobs/summary").then(({ data }) => {
      if (!active) return;
      if (!Number.isFinite(data?.total)) {
        throw new Error("The jobs summary returned an unexpected response.");
      }
      setJobCount(data.total);
      if (data?.sampleJob?.sourceProvider !== "jobbridge-fallback") {
        setSampleJob(data?.sampleJob || null);
      }
    }).catch((error) => {
      console.error("Could not load live job count:", error);
      if (active) setJobSummaryError("Live job count could not be loaded right now.");
    }).finally(() => {
      if (active) setIsLoadingJobSummary(false);
    });
    api.get("/jobs/featured-employers?limit=12").then(({ data }) => {
      if (!active) return;
      setFeaturedEmployers(Array.isArray(data?.employers) ? data.employers : []);
      setFeaturedEmployerTotal(Number.isFinite(data?.total) ? data.total : 0);
      setFeaturedEmployerError("");
    }).catch((error) => {
      if (!active) return;
      console.error("Could not load featured employers:", error);
      setFeaturedEmployerError("Featured employers could not be loaded right now.");
    }).finally(() => {
      if (active) setIsLoadingFeaturedEmployers(false);
    });
    return () => { active = false; };
  }, []);

  const handleSearch = (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (searchTerm.trim()) params.set("q", searchTerm.trim());
    if (country) params.set("country", country);
    if (city && country !== "Worldwide") params.set("city", city);
    if (country === "Worldwide") params.set("isRemote", "true");
    if (workplaceType) params.set("workplaceType", workplaceType);
    if (jobType && jobType !== "All") params.set("jobType", jobType);
    navigate(`/jobs${params.size ? `?${params.toString()}` : ""}`);
  };

  const handleToggleFeaturedEmployers = async () => {
    if (showAllEmployers) {
      setShowAllEmployers(false);
      return;
    }
    if (featuredEmployers.length >= featuredEmployerTotal) {
      setShowAllEmployers(true);
      return;
    }
    if (isLoadingAllEmployers) return;

    setIsLoadingAllEmployers(true);
    try {
      const { data } = await api.get("/jobs/featured-employers?all=true");
      setFeaturedEmployers(Array.isArray(data?.employers) ? data.employers : []);
      setFeaturedEmployerTotal(Number.isFinite(data?.total) ? data.total : 0);
      setShowAllEmployers(true);
      setFeaturedEmployerError("");
    } catch (error) {
      console.error("Could not load all featured employers:", error);
      setFeaturedEmployerError("All featured employers could not be loaded right now.");
    } finally {
      setIsLoadingAllEmployers(false);
    }
  };

  useEffect(() => {
    setCity("");
  }, [country]);

  // Auto-rotate carousel
  useEffect(() => {
    if (isPaused) return;

    const interval = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % slides);
    }, 30000); // Change slide every 30 seconds

    return () => clearInterval(interval);
  }, [isPaused]); // Intersection Observer for stats animation
  const goToSlide = (index) => {
    setCurrentSlide(index);
  };

  const scrollToFeatures = () => {
    const featuresSection = document.getElementById("features-section");
    featuresSection?.scrollIntoView({ behavior: "smooth" });
  };
  const selectedCountry = Array.isArray(locations)
    ? locations.find((location) => location.country === country)
    : null;

  return (
    <div className="bg-neutral">
      {/* Hero Carousel Container */}
      <section
        className="relative h-screen w-screen overflow-hidden"
        style={{ maxHeight: "100vh", maxWidth: "100vw" }}
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
      >
        {/* Slide 1: Job Search Hero */}
        <div
          className={`absolute top-0 left-0 right-0 bottom-0 text-white transition-opacity duration-700 ${
            currentSlide === 0 ? "opacity-100 z-10" : "opacity-0 z-0"
          }`}
          style={{
            backgroundImage: `url(${heroImg})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            pointerEvents: currentSlide === 0 ? "auto" : "none",
          }}
        >
          <div
            className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/40 to-black/20"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-20"
            aria-hidden="true"
            style={{
              backgroundImage:
                "radial-gradient(rgba(255,255,255,0.15) 1px, transparent 1px)",
              backgroundSize: "24px 24px",
            }}
          />
          <div className="relative w-full h-full overflow-y-auto overflow-x-hidden pointer-events-auto">
            <div className="min-h-full flex flex-col justify-center px-4 py-8 md:px-8 md:py-12">
              <div className="max-w-6xl mx-auto w-full text-center">
                <h1 className="text-2xl sm:text-3xl md:text-5xl font-extrabold mb-3 md:mb-4 drop-shadow leading-tight">
                  Find Your Dream Job in Africa
                </h1>
                <p className="text-sm sm:text-base md:text-lg mb-4 md:mb-8 text-gray-100 max-w-2xl mx-auto leading-relaxed">
                      Find relevant jobs across Africa and access direct application information in one place.
                    </p>
                <form
                  onSubmit={handleSearch}
                  className="bg-white/90 backdrop-blur-md rounded-md md:rounded-xl shadow-2xl p-2 md:p-6 max-w-4xl mx-auto"
                >
                  {/* Job type chips */}
                  <div className="flex flex-wrap justify-center gap-1 md:gap-2 mb-1.5 md:mb-4">
                    {[
                      "All",
                      "Full-Time",
                      "Part-Time",
                      "Contract",
                      "Remote",
                      "Internship",
                    ].map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setJobType(t)}
                        className={`px-1.5 md:px-3 py-0.5 md:py-1 rounded-full text-[10px] md:text-sm font-medium ${
                          jobType === t
                            ? "bg-primary text-black"
                            : "bg-white/60 text-gray-700"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-1.5 mb-1.5 md:mb-0 md:grid-cols-5 md:gap-4">
                    <label className="flex items-center md:border-r md:border-gray-300 md:pr-4">
                      <span className="sr-only">Job title or keyword</span>
                      <span
                        className="text-gray-400 text-lg md:text-2xl mr-2 md:mr-3"
                        aria-hidden
                      >
                        🔍
                      </span>
                      <input
                        type="text"
                        placeholder="Job title or keyword"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full outline-none text-gray-700 placeholder-gray-400 bg-transparent text-sm md:text-base"
                      />
                    </label>

                    <div className="md:border-r md:border-gray-300 md:pr-4">
                      <label className="sr-only">Country</label>
                      <select
                        value={country}
                        onChange={(e) => setCountry(e.target.value)}
                        aria-label="Country, region, or global remote"
                        className="w-full p-1.5 md:p-2 rounded bg-white/80 text-gray-800 text-sm md:text-base"
                      >
                        <option value="">All locations</option>
                        {(Array.isArray(locations) ? locations : []).map((loc) => (
                          <option key={loc.country} value={loc.country}>
                            {loc.country}
                          </option>
                        ))}
                        <option value="Worldwide">Worldwide / Global Remote</option>
                      </select>
                    </div>

                    <div className={country === "Worldwide" ? "hidden" : ""}>
                      <select
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        aria-label="City"
                        disabled={country === "Worldwide" || !country}
                        className="w-full p-1.5 md:p-2 rounded bg-white/80 text-gray-800 text-sm md:text-base"
                      >
                        <option value="">All cities</option>
                        {(Array.isArray(selectedCountry?.cities) ? selectedCountry.cities : []).map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                      </select>
                    </div>

                    <select
                      value={workplaceType}
                      onChange={(event) => setWorkplaceType(event.target.value)}
                      aria-label="Work mode"
                      className="w-full rounded bg-white/80 p-1.5 text-sm text-gray-800 md:p-2 md:text-base"
                    >
                      <option value="">Any work mode</option>
                      <option value="remote">Remote</option>
                      <option value="hybrid">Hybrid</option>
                      <option value="on-site">On-site</option>
                    </select>

                    <button
                      type="submit"
                      className="bg-accent text-white px-3 md:px-8 py-1.5 md:py-3 rounded-md hover:bg-red-700 transition font-semibold text-sm md:text-lg w-full md:w-auto"
                    >
                      Search Jobs
                    </button>
                  </div>

                  <div className="mt-1.5 md:mt-2 text-[10px] md:text-sm text-gray-600">
                    Trending:{" "}
                    <button
                      type="button"
                      onClick={() => setSearchTerm("Software Engineer")}
                      aria-pressed={searchTerm === "Software Engineer"}
                      className="underline hover:text-gray-800"
                    >
                      Software Engineer
                    </button>{" "}
                    •{" "}
                    <button
                      type="button"
                      onClick={() => setSearchTerm("Data Analyst")}
                      aria-pressed={searchTerm === "Data Analyst"}
                      className="underline hover:text-gray-800"
                    >
                      Data Analyst
                    </button>{" "}
                    •{" "}
                    <button
                      type="button"
                      onClick={() => setSearchTerm("Product Manager")}
                      aria-pressed={searchTerm === "Product Manager"}
                      className="underline hover:text-gray-800"
                    >
                      Product Manager
                    </button>
                  </div>
                </form>
                <div className="mt-2 md:mt-6 flex flex-col sm:flex-row items-center justify-center gap-1.5 md:gap-4 px-2">
                  <Link
                    to="/jobs"
                    className="inline-flex items-center px-3 md:px-6 py-1.5 md:py-3 rounded-md bg-primary text-black font-semibold hover:brightness-95 transition text-xs md:text-base w-full sm:w-auto justify-center"
                  >
                    Browse Jobs
                  </Link>
                  <Link
                    to="/employers"
                    className="inline-flex items-center px-3 md:px-6 py-1.5 md:py-3 rounded-md border border-white/70 text-white hover:bg-white/10 transition text-xs md:text-base w-full sm:w-auto justify-center"
                  >
                    Post a Job
                  </Link>
                </div>
                <div className="mt-2 flex flex-col items-center justify-center gap-1.5 px-2 sm:flex-row">
                  <Link
                    to="/jobs?scope=local"
                    className="inline-flex w-full items-center justify-center rounded-md border border-white/70 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10 sm:w-auto md:px-4 md:py-2 md:text-sm"
                  >
                    Nigeria &amp; Local Onsite Roles
                  </Link>
                  <Link
                    to="/jobs?scope=remote"
                    className="inline-flex w-full items-center justify-center rounded-md border border-white/70 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10 sm:w-auto md:px-4 md:py-2 md:text-sm"
                  >
                    Worldwide Remote Roles
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Slide 2: Mission Statement */}
        <div
          className={`absolute top-0 left-0 right-0 bottom-0 text-white transition-opacity duration-700 ${
            currentSlide === 1 ? "opacity-100 z-10" : "opacity-0 z-0"
          }`}
          style={{
            backgroundImage: "url(/hero-mission.jpg)",
            backgroundSize: "cover",
            backgroundPosition: "center",
            pointerEvents: currentSlide === 1 ? "auto" : "none",
          }}
        >
          <div
            className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/50 to-black/70"
            aria-hidden="true"
          />
          <div className="relative w-full h-full overflow-y-auto overflow-x-hidden">
            <div className="min-h-full flex flex-col justify-center px-4 py-12 md:px-12 md:py-20">
              <div className="max-w-5xl mx-auto w-full text-center">
                <h2 className="text-2xl sm:text-3xl md:text-5xl font-extrabold mb-4 md:mb-6 leading-tight drop-shadow-lg">
                  Connecting Africa's Talent with Meaningful Work
                </h2>
                <p className="text-sm sm:text-base md:text-2xl mb-4 md:mb-6 text-gray-100 leading-relaxed max-w-3xl mx-auto">
                  JobBridge Africa — a youth empowerment initiative born from
                  the Power Learn Project (PLP) of Africa — is connecting
                  Africa's talent with meaningful work through AI‑driven job
                  matching.
                </p>
                <p className="text-xs sm:text-sm md:text-xl text-gray-200 max-w-2xl mx-auto mb-6 md:mb-8">
                  The platform advances{" "}
                  <span className="font-semibold text-primary">UN SDG 8</span>{" "}
                  by promoting sustainable employment and inclusive economic
                  growth across the continent.
                </p>
                <div className="mt-6 md:mt-10 flex flex-col sm:flex-row items-center justify-center gap-2 md:gap-4">
                  <Link
                    to="/about"
                    className="inline-flex items-center px-4 md:px-8 py-2 md:py-3 rounded-md bg-white text-gray-900 font-semibold hover:bg-gray-100 transition shadow-lg text-xs md:text-base w-full sm:w-auto justify-center"
                  >
                    Learn More About Us
                  </Link>
                  <Link
                    to="/sdg-impact"
                    className="inline-flex items-center px-4 md:px-8 py-2 md:py-3 rounded-md border-2 border-white/80 text-white hover:bg-white/10 transition text-xs md:text-base w-full sm:w-auto justify-center"
                  >
                    Our SDG 8 Impact
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Dots */}
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 flex gap-3 z-20">
          {[...Array(slides)].map((_, index) => (
            <button
              key={index}
              onClick={() => goToSlide(index)}
              className={`w-3 h-3 rounded-full transition-all duration-300 ${
                currentSlide === index
                  ? "bg-white w-8"
                  : "bg-white/50 hover:bg-white/75"
              }`}
              aria-label={`Go to slide ${index + 1}`}
            />
          ))}
        </div>

        {/* Scroll Down Indicator */}
        <button
          onClick={scrollToFeatures}
          className="absolute bottom-20 left-1/2 -translate-x-1/2 text-white/80 hover:text-white transition-all animate-bounce cursor-pointer z-20"
          aria-label="Scroll to features"
        >
          <svg
            className="w-8 h-8"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M19 14l-7 7m0 0l-7-7m7 7V3"
            />
          </svg>
        </button>
      </section>

      {/* Features Section */}
      <section id="features-section" className="max-w-7xl mx-auto py-16 px-8">
        <h2 className="text-3xl font-bold text-center mb-12 text-primary">
          Why Choose JobBridge Africa?
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <Link
            to="/ai-matching"
            className="bg-white p-6 rounded-lg shadow-md text-center hover:shadow-xl transition-shadow"
          >
            <div className="text-5xl mb-4">🎯</div>
            <h3 className="text-xl font-semibold mb-2">AI-Powered Matching</h3>
            <p className="text-gray-600 mb-3">
              Our intelligent system matches your skills with the perfect
              opportunities.
            </p>
            <span className="text-primary font-medium hover:underline">
              Learn More →
            </span>
          </Link>
          <Link
            to="/pan-african-network"
            className="bg-white p-6 rounded-lg shadow-md text-center hover:shadow-xl transition-shadow"
          >
            <div className="text-5xl mb-4">🌍</div>
            <h3 className="text-xl font-semibold mb-2">Pan-African Network</h3>
            <p className="text-gray-600 mb-3">
              Access opportunities across all African countries in one platform.
            </p>
            <span className="text-primary font-medium hover:underline">
              Learn More →
            </span>
          </Link>
          <Link
            to="/sdg-impact"
            className="bg-white p-6 rounded-lg shadow-md text-center hover:shadow-xl transition-shadow"
          >
            <div className="text-5xl mb-4">💼</div>
            <h3 className="text-xl font-semibold mb-2">Decent Work (SDG 8)</h3>
            <p className="text-gray-600 mb-3">
              Supporting sustainable employment and economic growth.
            </p>
            <span className="text-primary font-medium hover:underline">
              Learn More →
            </span>
          </Link>
        </div>
      </section>

      <section aria-labelledby="job-alerts-how-it-works" className="mx-auto max-w-7xl px-6 pb-12 md:px-8">
        <div className="rounded-3xl border border-amber-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="max-w-2xl">
            <p className="text-sm font-bold uppercase tracking-wide text-terracotta">A better way to find your next role</p>
            <h2 id="job-alerts-how-it-works" className="mt-2 text-3xl font-black text-charcoal">How job matching works</h2>
            <p className="mt-3 text-slate-600">Set your preferences once, then review relevant roles on your schedule.</p>
          </div>
          <ol className="mt-7 grid gap-4 md:grid-cols-4">
            {[
              ["1", "Build your profile", "Add your skills, experience, target roles, and preferred locations."],
              ["2", "Get matched", "Rule-based matching ranks active, eligible jobs against your profile."],
              ["3", "Choose your cadence", "Opt in to daily or weekly job-match email alerts."],
              ["4", "Apply or unsubscribe", "Open a listing to apply, or unsubscribe from email updates any time."],
            ].map(([step, title, detail]) => (
              <li key={step} className="rounded-2xl bg-slate-50 p-5">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 font-black text-charcoal">{step}</span>
                <h3 className="mt-4 font-bold text-charcoal">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">{detail}</p>
              </li>
            ))}
          </ol>
          <Link to="/profile?tab=alerts" className="mt-6 inline-flex rounded-lg bg-terracotta px-5 py-3 font-semibold text-white hover:bg-terracotta-dark">
            Manage job alerts
          </Link>
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-6 px-6 py-12 md:grid-cols-2 md:px-8">
        <article className="rounded-3xl bg-charcoal p-8 text-white shadow-lg">
          <p className="text-sm font-bold uppercase tracking-[0.16em] text-amber-300">
            Skills meet opportunity
          </p>
          <h2 className="mt-3 text-3xl font-black">Refine your CV for the role you want</h2>
          <p className="mt-3 text-stone-300">
            Get an ATS-focused summary, see potential keyword gaps, and surface relevant experience.
          </p>
          <Link
            to="/ai-cv-tool"
            className="mt-6 inline-flex rounded-xl bg-amber-400 px-5 py-3 font-bold text-charcoal hover:bg-amber-300"
          >
            Open CV Refinisher
          </Link>
        </article>
        <article className="rounded-3xl bg-[#0f172a] p-8 text-white shadow-lg">
          <p className="text-sm font-bold uppercase tracking-[0.16em] text-[#facc15]">
            Royal Merchant partnership
          </p>
          <h2 className="mt-3 text-3xl font-black">Study Now, Pay Later</h2>
          <p className="mt-4 inline-flex rounded-full bg-[#eab308] px-3 py-1 text-sm font-extrabold text-[#0f172a]">
            Coming Soon — Research &amp; Model Design Phase
          </p>
          <p className="mt-3 leading-relaxed text-slate-200">
            SNPL financing is not active. Learn about the cooperative partnership, planned sponsorship tracks, and responsible design work.
          </p>
          <Link
            to="/royal-merchant"
            className="mt-6 inline-flex rounded-xl bg-[#d97706] px-5 py-3 font-bold text-white hover:bg-[#b45309]"
          >
            Explore the partnership
          </Link>
        </article>
      </section>

      <section className="mx-auto max-w-7xl px-6 py-8 md:px-8">
        <div className="grid gap-6 lg:grid-cols-3">
          <article className="rounded-2xl bg-white p-6 shadow-sm lg:col-span-2">
            <h2 className="text-2xl font-bold text-charcoal">See Matching in Action</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Explore a match, confirm the role is right for you, and choose where to apply.
            </p>
            <ol className="mt-5 grid gap-4 sm:grid-cols-2">
              {[
                ["Review the role", "Check the full description, requirements, location, and eligibility."],
                ["Choose how to apply", "Apply on JobBridge or continue to the employer’s official site."],
              ].map(([title, detail]) => (
                <li key={title} className="rounded-xl bg-slate-50 p-4">
                  <h3 className="font-bold">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-slate-600">{detail}</p>
                </li>
              ))}
            </ol>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link to="/employers" className="rounded-lg bg-terracotta px-5 py-3 font-semibold text-white">I’m an employer</Link>
              <Link to="/jobs" className="rounded-lg border border-slate-300 px-5 py-3 font-semibold text-slate-800">Explore jobs</Link>
            </div>
          </article>
          <article className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
            <p className="text-sm font-bold uppercase tracking-wide text-terracotta">A sample match</p>
            {sampleJob ? (
              <>
                <h3 className="mt-3 text-xl font-bold text-charcoal">{sampleJob.title}</h3>
                <p className="mt-1 text-slate-700">{sampleJob.companyName} · {sampleJob.location}</p>
                <p className="mt-3 text-sm text-slate-600">This example is selected from a current listing; check the full description for location and eligibility requirements.</p>
                <Link to={getJobPath(sampleJob)} className="mt-4 inline-block font-semibold text-terracotta underline">View this role</Link>
              </>
            ) : (
              <>
                <h3 className="mt-3 text-xl font-bold text-charcoal">Roles matched to your search</h3>
                <p className="mt-2 text-slate-700">Filter opportunities by location and work arrangement, then review the employer’s complete requirements before applying.</p>
                <Link to="/jobs" className="mt-4 inline-block font-semibold text-terracotta underline">Browse job matches</Link>
              </>
            )}
          </article>
        </div>
        <div className="mt-6 rounded-xl bg-charcoal p-5 text-white">
          <p className="text-sm text-slate-300">Current active listings on JobBridge Africa</p>
          {isLoadingJobSummary ? (
            <div role="status" aria-label="Loading active listings" className="mt-2 h-9 w-28 animate-pulse rounded bg-white/20" />
          ) : jobSummaryError ? (
            <p role="status" className="mt-2 text-sm text-slate-200">{jobSummaryError}</p>
          ) : (
            <p className="mt-1 text-3xl font-black">{jobCount.toLocaleString()}</p>
          )}
        </div>
        {(isLoadingFeaturedEmployers || featuredEmployers.length > 0 || featuredEmployerError) && (
          <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm">
            <h2 className="text-xl font-bold text-charcoal">Featured employers in current listings</h2>
            <p className="mt-1 text-sm text-slate-600">Ranked from active listings by listing volume and recent activity.</p>
            {featuredEmployerError && <p role="status" className="mt-3 text-sm text-slate-600">{featuredEmployerError}</p>}
            {isLoadingFeaturedEmployers ? (
              <ul role="status" aria-label="Loading featured employers" className="mt-4 flex flex-wrap gap-3">
                {Array.from({ length: 12 }, (_, index) => (
                  <li key={`employer-skeleton-${index}`} aria-hidden="true" className="h-9 w-28 animate-pulse rounded-full bg-slate-100" />
                ))}
              </ul>
            ) : (
            <ul className="mt-4 flex flex-wrap gap-3">
              {(showAllEmployers ? featuredEmployers : featuredEmployers.slice(0, 12)).map((employer) => (
                <li key={employer.name.toLocaleLowerCase("en")} className="rounded-full border border-slate-200 text-sm font-semibold text-slate-700">
                  <Link
                    to={`/jobs?company=${encodeURIComponent(employer.name)}`}
                    className="inline-flex items-center gap-2 rounded-full px-4 py-2 hover:border-primary hover:bg-amber-50 hover:text-charcoal"
                  >
                    {employer.name}
                    <span className="text-xs font-normal text-slate-500">{employer.listingCount}</span>
                  </Link>
                </li>
              ))}
            </ul>
            )}
            {featuredEmployerTotal > 12 && (
              <button
                type="button"
                onClick={handleToggleFeaturedEmployers}
                disabled={isLoadingAllEmployers}
                className="mt-4 font-semibold text-terracotta underline"
              >
                {isLoadingAllEmployers
                  ? "Loading employers…"
                  : showAllEmployers
                    ? "Show fewer employers"
                    : `View all ${featuredEmployerTotal} employers`}
              </button>
            )}
          </section>
        )}
      </section>

      <section className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-6 pb-12 text-sm text-stone-600 md:flex-row md:items-center md:px-8">
        <p className="rounded-full bg-white px-4 py-2">
          Advancing UN SDG 8: Decent Work and Economic Growth
        </p>
        <p>Worldwide remote listings curated through our Global Partner Feeds.</p>
        <Link to="/pricing" className="font-bold text-terracotta underline">
          View plans
        </Link>
      </section>

    </div>
  );
};

export default Home;
