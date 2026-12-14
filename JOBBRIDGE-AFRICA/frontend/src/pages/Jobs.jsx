import { useEffect, useState } from "react";
import { useLocation, useSearchParams, Link } from "react-router-dom";
import api from "../services/api";
import JobCard from "../components/JobCard";
import locations from "../data/jobLocations";

const Jobs = () => {
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [pagination, setPagination] = useState({
    page: 1,
    totalPages: 1,
    total: 0,
    nextCursor: null,
    scopeCounts: { all: 0, local: 0, remote: 0 },
  });
  const [searchParams, setSearchParams] = useSearchParams();

  // Filter states
  const [filters, setFilters] = useState({
    search: searchParams.get("search") || searchParams.get("q") || "",
    scope: searchParams.get("scope") || "all",
    company: searchParams.get("company") || "",
    location: searchParams.get("location") || "",
    country: searchParams.get("country") || "",
    city: searchParams.get("city") || "",
    jobType: searchParams.get("jobType") || "",
    eligibilityScope: searchParams.get("eligibilityScope") || "",
    timezonePolicy: searchParams.get("timezonePolicy") || "",
    isRemote: searchParams.get("isRemote") || "",
    workplaceType: searchParams.get("workplaceType") || "",
    salary: searchParams.get("salary") || "",
    datePosted: searchParams.get("datePosted") || "",
    experience: searchParams.get("experience") || "",
    category: searchParams.get("category") || "",
  });

  const [email, setEmail] = useState("");
  const [alertConsent, setAlertConsent] = useState(false);
  const [alertStatus, setAlertStatus] = useState("");
  const [alertSubmitting, setAlertSubmitting] = useState(false);
  const { search } = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(search);
    const seniority = params.get("seniority") || "";
    setFilters({
      search: params.get("q") || params.get("search") || "",
      scope: params.get("scope") || "all",
      company: params.get("company") || "",
      location: params.get("location") || "",
      country: params.get("country") || "",
      city: params.get("city") || "",
      jobType: params.get("jobType") || "",
      eligibilityScope: params.get("eligibilityScope") || "",
      timezonePolicy: params.get("timezonePolicy") || "",
      isRemote: params.get("remote") || params.get("isRemote") || "",
      workplaceType: params.get("workplaceType") || "",
      salary: params.get("salary") || "",
      datePosted: params.get("datePosted") || "",
      experience: params.get("experience") || (
        seniority === "entry" ? "entry" : seniority === "mid" ? "mid" : seniority === "senior" ? "senior" : ""
      ),
      category: params.get("category") || "",
    });
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams(search);
      params.set("limit", "24");
      try {
        const { data } = await api.get(`/jobs?${params.toString()}`, {
          signal: controller.signal,
        });
        const loadedJobs = Array.isArray(data) ? data : data?.jobs;
        if (!Array.isArray(loadedJobs)) {
          throw new Error("The jobs service returned an unexpected response.");
        }
        setJobs(loadedJobs);
        setPagination({
          page: data.page || 1,
          totalPages: data.totalPages || 1,
          total: data.total ?? loadedJobs.length,
          nextCursor: data.nextCursor || null,
          scopeCounts: {
            all: data.scopeCounts?.all ?? data.total ?? loadedJobs.length,
            local: data.scopeCounts?.local ?? 0,
            remote: data.scopeCounts?.remote ?? 0,
          },
        });
        setError("");
      } catch (err) {
        if (controller.signal.aborted || err.code === "ERR_CANCELED") return;
        console.error("Failed to load jobs:", err);
        const message = err.response?.data?.message
          || (err.request
            ? "We couldn’t reach the jobs service. Check your connection and try again."
            : err.message || "Jobs could not be loaded. Please try again.");
        setJobs([]);
        setPagination({
          page: 1,
          totalPages: 1,
          total: 0,
          nextCursor: null,
          scopeCounts: { all: 0, local: 0, remote: 0 },
        });
        setError(message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, retryKey]);

  const handleScopeChange = (scope) => {
    const params = new URLSearchParams(searchParams);
    if (scope === "all") params.delete("scope");
    else params.set("scope", scope);
    params.delete("cursor");
    params.set("page", "1");
    setSearchParams(params);
  };

  const handleFilterChange = (key, value) => {
    const legacyNonRemote = key === "workplaceType" && value === "non-remote";
    const newFilters = {
      ...filters,
      [key]: legacyNonRemote ? "" : value,
      ...(legacyNonRemote ? { isRemote: "false" } : {}),
      ...(key === "country" ? { city: "" } : {}),
      ...(key === "location" ? { country: "", city: "" } : {}),
      ...(key === "location" || key === "country" || key === "city"
        ? { location: key === "location" ? value : "" }
        : {}),
      ...(key === "workplaceType" && !legacyNonRemote ? { isRemote: "" } : {}),
      ...(key === "country" && value === "Worldwide" ? { isRemote: "true" } : {}),
      ...(key === "country" && value !== "Worldwide" && filters.country === "Worldwide"
        ? { isRemote: "" }
        : {}),
    };
    setFilters(newFilters);

    // Update URL params
    const params = new URLSearchParams();
    Object.entries(newFilters).forEach(([k, v]) => {
      if (!v || k === "experience" || k === "isRemote" || k === "country" || k === "city" || (k === "scope" && v === "all")) return;
      params.set(k === "search" ? "q" : k, v);
    });
    if (newFilters.country && !newFilters.location) params.set("country", newFilters.country);
    if (newFilters.city && !newFilters.location) params.set("city", newFilters.city);
    if (newFilters.isRemote && !newFilters.workplaceType) params.set("remote", newFilters.isRemote);
    if (newFilters.experience) {
      const seniority = {
        entry: "entry",
        mid: "mid",
        senior: "senior",
      }[newFilters.experience];
      if (seniority) params.set("seniority", seniority);
      if (newFilters.experience === "internship") params.set("jobType", "Internship");
      params.set("experience", newFilters.experience);
    }
    params.set("page", "1");
    setSearchParams(params);
  };

  const handleNewsletterSubscribe = async (e) => {
    e.preventDefault();
    setAlertStatus("");
    setAlertSubmitting(true);
    try {
      const { data } = await api.post("/job-alerts", {
        email,
        keyword: filters.search,
        location: filters.location || filters.city || filters.country,
        remote: filters.workplaceType === "remote" || filters.isRemote === "true"
          ? true
          : filters.workplaceType || filters.isRemote === "false"
            ? false
            : null,
        jobType: filters.jobType,
        category: filters.category,
        consent: alertConsent,
      });
      setAlertStatus(data.message);
      setEmail("");
      setAlertConsent(false);
    } catch (requestError) {
      setAlertStatus(requestError.response?.data?.message || "We couldn't save your job alert. Please try again.");
    } finally {
      setAlertSubmitting(false);
    }
  };

  const resetFilters = () => {
    setFilters({
      search: "",
      scope: "all",
      company: "",
      location: "",
      country: "",
      city: "",
      jobType: "",
      eligibilityScope: "",
      timezonePolicy: "",
      isRemote: "",
      workplaceType: "",
      salary: "",
      datePosted: "",
      experience: "",
      category: "",
    });
    setSearchParams({});
  };

  return (
    <div className="max-w-7xl mx-auto p-6">
      {/* Back to Dashboard Link */}
      <Link
        to="/"
        className="text-primary hover:underline mb-4 inline-flex items-center gap-2 font-medium"
      >
          <span>←</span> Back to Home
      </Link>

      <h1 className="text-3xl font-bold mb-2 text-charcoal">Find Your Dream Job</h1>
      <p className="mb-6 text-sm text-stone-600">
        Explore active opportunities across Africa and worldwide. Search by any city, country, or
        region, then narrow results by remote, hybrid, or on-site work arrangements.
      </p>
      <p className="mb-6 inline-flex rounded-full bg-amber-100 px-4 py-2 text-sm font-semibold text-terracotta-dark">
        UN SDG 8 · Decent Work and Economic Growth · Africa-first matching
      </p>
      {filters.company && (
        <p className="mb-5 flex flex-wrap items-center gap-2 text-sm text-slate-700">
          Showing active listings from <strong>{filters.company}</strong>
          <button type="button" onClick={() => handleFilterChange("company", "")} className="font-semibold text-primary underline">
            Clear employer filter
          </button>
        </p>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,1fr))]">
        {/* Filters Sidebar */}
        <aside className="min-w-0 space-y-6">
          <div className="bg-white p-4 rounded-lg shadow">
            <label htmlFor="job-search" className="mb-2 block font-bold">Search jobs</label>
            <input
              id="job-search"
              type="search"
              value={filters.search}
              onChange={(event) => handleFilterChange("search", event.target.value)}
              placeholder="Title, company, or keyword"
              className="w-full rounded border p-2"
            />
          </div>

          <div className="bg-white p-4 rounded-lg shadow">
            <label htmlFor="job-category" className="mb-2 block font-bold">Category</label>
            <input
              id="job-category"
              type="search"
              value={filters.category}
              onChange={(event) => handleFilterChange("category", event.target.value)}
              placeholder="e.g. Engineering"
              className="w-full rounded border p-2"
            />
          </div>

          <div className="bg-white p-4 rounded-lg shadow">
            <label htmlFor="job-location-search" className="mb-2 block font-bold">Search worldwide locations</label>
            <input
              id="job-location-search"
              type="search"
              list="job-location-options"
              value={filters.location}
              onChange={(event) => handleFilterChange("location", event.target.value)}
              placeholder="City, country, or region"
              className="w-full rounded border p-2"
            />
            <datalist id="job-location-options">
              {Array.from(new Set([
                "Africa",
                "Europe",
                "North America",
                "South America",
                "Asia",
                "Asia-Pacific",
                "Middle East",
                "Oceania",
                "Worldwide",
                ...locations.map((item) => item.country),
                ...locations.flatMap((item) => item.cities || []),
              ])).map((option) => <option key={option} value={option} />)}
            </datalist>
            <p className="mt-2 text-xs text-gray-500">Enter any country, city, or region—not only a suggestion.</p>
          </div>

          {/* Location Filter */}
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-bold mb-3">📍 Location</h3>
            <select
              value={filters.country}
              onChange={(e) => handleFilterChange("country", e.target.value)}
              className="w-full p-2 border rounded mb-2"
            >
              <option value="">All locations</option>
              {locations.map((loc) => (
                <option key={loc.country} value={loc.country}>
                  {loc.country}
                </option>
              ))}
              <option value="Worldwide">Worldwide / Global Remote</option>
            </select>
            {filters.country && filters.country !== "Worldwide" && (
              <select
                value={filters.city}
                onChange={(e) => handleFilterChange("city", e.target.value)}
                className="w-full p-2 border rounded"
              >
                <option value="">All Cities</option>
                {locations
                  .find((l) => l.country === filters.country)
                  ?.cities?.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
              </select>
            )}
          </div>

          {/* Salary Filter */}
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-bold mb-3">💰 Salary</h3>
            <select
              value={filters.salary}
              onChange={(e) => handleFilterChange("salary", e.target.value)}
              className="w-full p-2 border rounded"
            >
              <option value="">All Ranges</option>
              <option value="hourly">Hourly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>

          {/* Date Posted Filter */}
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-bold mb-3">📅 Date Posted</h3>
            <select
              value={filters.datePosted}
              onChange={(e) => handleFilterChange("datePosted", e.target.value)}
              className="w-full p-2 border rounded"
            >
              <option value="">All Time</option>
              <option value="24h">Last 24 Hours</option>
              <option value="7d">Past Week</option>
              <option value="30d">Past Month</option>
            </select>
          </div>

          {/* Work Experience Filter */}
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-bold mb-3">🎓 Work Experience</h3>
            <select
              value={filters.experience}
              onChange={(e) => handleFilterChange("experience", e.target.value)}
              className="w-full p-2 border rounded"
            >
              <option value="">Any Experience</option>
              <option value="internship">Internship</option>
              <option value="entry">Entry Level</option>
              <option value="mid">Mid Level</option>
              <option value="senior">Senior Level</option>
            </select>
          </div>

          {/* Employment Type Filter */}
          <div className="bg-white p-4 rounded-lg shadow">
            <h3 className="font-bold mb-3">💼 Employment type</h3>
            <select
              value={filters.jobType}
              onChange={(e) => handleFilterChange("jobType", e.target.value)}
              className="w-full p-2 border rounded"
            >
              <option value="">All Types</option>
              <option value="Full-Time">Full-Time</option>
              <option value="Part-Time">Part-Time</option>
              <option value="Contract">Contract</option>
              <option value="Internship">Internship</option>
            </select>
          </div>

          <div className="bg-white p-4 rounded-lg shadow">
            <label htmlFor="eligibility-filter" className="mb-3 block font-bold">🌍 Eligibility / region</label>
            <select
              id="eligibility-filter"
              value={filters.eligibilityScope}
              onChange={(event) => handleFilterChange("eligibilityScope", event.target.value)}
              className="w-full rounded border p-2"
            >
              <option value="">All unrestricted listings (default)</option>
              <option value="worldwide">Worldwide / global</option>
              <option value="africa_friendly">Africa-friendly</option>
            </select>
          </div>

          <div className="bg-white p-4 rounded-lg shadow">
            <label htmlFor="timezone-filter" className="mb-3 block font-bold">🕒 Timezone / overlap</label>
            <select
              id="timezone-filter"
              value={filters.timezonePolicy}
              onChange={(event) => handleFilterChange("timezonePolicy", event.target.value)}
              className="w-full rounded border p-2"
            >
              <option value="">Any timezone</option>
              <option value="africa_eu_friendly">Africa / EU-friendly</option>
              <option value="flexible_async">Flexible / async</option>
              <option value="specific_timezone">Specific timezone stated</option>
            </select>
          </div>

          <div className="bg-white p-4 rounded-lg shadow">
            <label htmlFor="remote-filter" className="mb-3 block font-bold">Work location</label>
            <select
              id="remote-filter"
              value={filters.workplaceType || (filters.isRemote === "true" ? "remote" : filters.isRemote === "false" ? "non-remote" : "")}
              onChange={(event) => handleFilterChange("workplaceType", event.target.value)}
              className="w-full rounded border p-2"
            >
              <option value="">All arrangements</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="on-site">On-site</option>
              {filters.isRemote === "false" && !filters.workplaceType && <option value="non-remote">Hybrid / on-site</option>}
            </select>
          </div>

          {/* Newsletter Subscription */}
          <div className="bg-primary/10 p-4 rounded-lg shadow">
            <h3 className="font-bold mb-2">✉️ Save a Job Alert</h3>
            <p className="text-sm text-gray-600 mb-3">
              Save your email and current search filters for job-alert updates. Automated email delivery is not active yet.
            </p>
            <form onSubmit={handleNewsletterSubscribe}>
              <input
                type="email"
                placeholder="Your email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full p-2 border rounded mb-2"
                required
              />
              <label className="mb-3 flex items-start gap-2 text-xs text-gray-700">
                <input type="checkbox" checked={alertConsent} onChange={(e) => setAlertConsent(e.target.checked)} required className="mt-0.5" />
                <span>I agree to receive job-alert emails if delivery becomes available. I can unsubscribe by contacting JobBridge Africa.</span>
              </label>
              <button
                type="submit"
                disabled={alertSubmitting}
                className="w-full bg-primary text-black px-4 py-2 rounded hover:brightness-95 transition font-semibold disabled:opacity-60"
              >
                {alertSubmitting ? "Saving…" : "Save alert preferences"}
              </button>
              {alertStatus && <p role="status" className="mt-3 text-sm text-gray-700">{alertStatus}</p>}
            </form>
          </div>

          {/* Resume Upload */}
          <div className="bg-secondary/10 p-4 rounded-lg shadow">
            <h3 className="font-bold mb-2">📄 Get Noticed Faster</h3>
            <p className="text-sm text-gray-600 mb-3">
              Upload your resume here to get noticed faster by Top Companies.
            </p>
            <Link to="/upload-resume" className="block w-full rounded bg-secondary px-4 py-2 text-center font-semibold text-white transition hover:brightness-95">
              Upload Resume
            </Link>
          </div>
        </aside>

        {/* Jobs List */}
        <main className="min-w-0 lg:col-span-3">
          <h2 className="text-2xl font-bold mb-4">
            Available Jobs {!loading && `(${pagination.total})`}
          </h2>
          <nav aria-label="Job scope filters" className="mb-5 grid grid-cols-1 gap-2 rounded-xl bg-slate-100 p-1.5 sm:grid-cols-3">
            {[
              { value: "all", label: "All Jobs", count: pagination.scopeCounts.all },
              { value: "local", label: "Nigeria & Local Onsite", count: pagination.scopeCounts.local },
              { value: "remote", label: "Worldwide Remote", count: pagination.scopeCounts.remote },
            ].map(({ value, label, count }) => {
              const isSelected = (searchParams.get("scope") || "all") === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleScopeChange(value)}
                  className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                    isSelected ? "bg-white text-primary shadow-sm" : "text-slate-700 hover:bg-white/70"
                  }`}
                >
                  <span>{label}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${isSelected ? "bg-primary/10 text-primary" : "bg-white text-slate-600"}`}>
                    {count.toLocaleString()}
                  </span>
                </button>
              );
            })}
          </nav>
          {error ? (
            <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-800">
              <h3 className="font-bold">Jobs are temporarily unavailable</h3>
              <p className="mt-1 text-sm">{error}</p>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setLoading(true);
                  setRetryKey((key) => key + 1);
                }}
                className="mt-4 rounded-lg bg-terracotta px-4 py-2 font-semibold text-white hover:bg-terracotta-dark"
              >
                Try again
              </button>
            </div>
          ) : loading ? (
            <div role="status" aria-live="polite" aria-label="Loading opportunities" className="grid min-w-0 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              <span className="sr-only">Loading opportunities…</span>
              {Array.from({ length: 8 }, (_, index) => (
                <div key={`job-skeleton-${index}`} aria-hidden="true" className="min-h-52 animate-pulse rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="h-4 w-2/3 rounded bg-slate-200" />
                  <div className="mt-3 h-3 w-1/2 rounded bg-slate-100" />
                  <div className="mt-6 h-3 w-full rounded bg-slate-100" />
                  <div className="mt-2 h-3 w-4/5 rounded bg-slate-100" />
                  <div className="mt-6 flex gap-2">
                    <div className="h-6 w-20 rounded-full bg-slate-100" />
                    <div className="h-6 w-16 rounded-full bg-slate-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : jobs.length === 0 ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <h3 className="text-xl font-bold text-slate-900">No jobs match these filters</h3>
              <p className="mt-2 text-slate-600">Try a broader keyword or location, or reset your filters to see all available jobs.</p>
              <button type="button" onClick={resetFilters} className="mt-5 rounded-lg bg-primary px-5 py-3 font-semibold text-white hover:brightness-95">
                Reset Filters
              </button>
            </section>
          ) : (
            <>
              <div className="grid min-w-0 gap-3 sm:gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {jobs.map((job) => (
                  <JobCard key={job._id} job={job} />
                ))}
              </div>
              {pagination.totalPages > 1 && (
                <nav aria-label="Job pages" className="mt-8 flex items-center justify-center gap-4">
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => {
                      const params = new URLSearchParams(searchParams);
                      params.set("page", String(pagination.page - 1));
                      setSearchParams(params);
                    }}
                    className="rounded-lg border px-4 py-2 font-semibold disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span className="text-sm text-stone-600">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => {
                      const params = new URLSearchParams(searchParams);
                      params.set("page", String(pagination.page + 1));
                      setSearchParams(params);
                    }}
                    className="rounded-lg border px-4 py-2 font-semibold disabled:opacity-50"
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
};

export default Jobs;
