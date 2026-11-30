import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import RecommendedRoles from "../components/RecommendedRoles";

const Dashboard = () => {
  const { user } = useAuth();

  if (!user) {
    return (
      <div className="mx-auto max-w-7xl p-8 text-center">
        <h2 className="mb-4 text-2xl font-bold">
          Please log in to access your dashboard
        </h2>
        <Link to="/login" className="text-primary hover:underline">
          Go to Login
        </Link>
      </div>
    );
  }

  const isJobSeeker = user.role === "job_seeker";
  const profileFields = [
    user.profileImageUrl,
    user.resumeUrl,
    user.country,
    user.bio,
    user.education?.length,
    user.experience?.length,
    user.skills?.length,
  ];
  const profileCompletion = isJobSeeker
    ? Math.round((profileFields.filter(Boolean).length / profileFields.length) * 100)
    : 100;
  const roleLabel = isJobSeeker
    ? "Job seeker"
    : user.role === "employer"
      ? "Employer"
      : "Administrator";

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:py-10">
      <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-amber-800">
            Account dashboard
          </p>
          <h1 className="mt-1 text-3xl font-bold text-slate-950">
            Welcome, {user.name}
          </h1>
          <p className="mt-2 text-slate-600">
            Your account, profile, and career activities in one place.
          </p>
        </div>
        <span className="rounded-full bg-emerald-100 px-4 py-2 text-sm font-semibold text-emerald-900">
          {roleLabel} account
        </span>
      </header>

      <section
        aria-label="Account activities"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        {isJobSeeker ? (
          <>
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-600">Profile status</p>
                  <p className="mt-1 text-3xl font-bold text-slate-950">
                    {profileCompletion}%
                  </p>
                </div>
                <span aria-hidden="true" className="text-2xl">👤</span>
              </div>
              <div
                role="progressbar"
                aria-label="Profile completeness"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={profileCompletion}
                className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"
              >
                <div
                  className="h-full rounded-full bg-amber-500 transition-all"
                  style={{ width: `${profileCompletion}%` }}
                />
              </div>
              <Link
                to="/profile"
                className="mt-4 inline-block text-sm font-semibold text-amber-800 hover:underline"
              >
                {profileCompletion === 100 ? "Review your profile" : "Complete your profile"} →
              </Link>
            </article>

            <Link
              to="/my-jobs"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-amber-400 hover:shadow-md"
            >
              <p className="text-sm font-semibold text-slate-600">Applications & saved jobs</p>
              <h2 className="mt-1 text-xl font-bold text-slate-950">Track your jobs</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                Review applications, update their status, and keep notes in your job tracker.
              </p>
              <span className="mt-3 inline-block text-sm font-semibold text-amber-800">
                Open My Jobs →
              </span>
            </Link>

            <Link
              to="/profile?tab=alerts"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-amber-400 hover:shadow-md"
            >
              <p className="text-sm font-semibold text-slate-600">Job alerts & newsletter</p>
              <h2 className="mt-1 text-xl font-bold text-slate-950">Manage notifications</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                Choose whether to receive job alerts and set their delivery frequency.
              </p>
              <span className="mt-3 inline-block text-sm font-semibold text-amber-800">
                Update alert preferences →
              </span>
            </Link>
          </>
        ) : (
          <>
            <Link
              to="/profile"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-amber-400 hover:shadow-md"
            >
              <p className="text-sm font-semibold text-slate-600">Account profile</p>
              <h2 className="mt-1 text-xl font-bold text-slate-950">Manage your details</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                Keep your contact and professional information up to date.
              </p>
              <span className="mt-3 inline-block text-sm font-semibold text-amber-800">
                Edit profile →
              </span>
            </Link>
            {user.role === "employer" && (
              <>
                <Link
                  to="/post-job"
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-amber-400 hover:shadow-md"
                >
                  <p className="text-sm font-semibold text-slate-600">Hiring</p>
                  <h2 className="mt-1 text-xl font-bold text-slate-950">Post a job</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    Reach qualified candidates across Africa.
                  </p>
                  <span className="mt-3 inline-block text-sm font-semibold text-amber-800">
                    Create a job listing →
                  </span>
                </Link>
                <Link
                  to="/employer-dashboard"
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-amber-400 hover:shadow-md"
                >
                  <p className="text-sm font-semibold text-slate-600">Hiring activity</p>
                  <h2 className="mt-1 text-xl font-bold text-slate-950">Manage applications</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    Review candidates and manage your job listings.
                  </p>
                  <span className="mt-3 inline-block text-sm font-semibold text-amber-800">
                    Open employer dashboard →
                  </span>
                </Link>
              </>
            )}
          </>
        )}
      </section>

      {isJobSeeker && (
        <>
          <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-slate-950">Profile summary</h2>
                <p className="mt-1 text-sm text-slate-600">
                  {user.country || "Add your location"}{user.email ? ` · ${user.email}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  to="/profile-view"
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  View profile
                </Link>
                <Link
                  to="/profile"
                  className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Edit profile
                </Link>
              </div>
            </div>
            <p className="mt-4 whitespace-pre-line leading-7 text-slate-700">
              {user.bio || "Add a professional summary to introduce your experience and career goals."}
            </p>
            <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
              <p className="text-sm text-slate-600">
                <span className="block font-semibold text-slate-900">Experience</span>
                {user.experience?.length || 0} {(user.experience?.length || 0) === 1 ? "role" : "roles"}
              </p>
              <p className="text-sm text-slate-600">
                <span className="block font-semibold text-slate-900">Education</span>
                {user.education?.length || 0} {(user.education?.length || 0) === 1 ? "entry" : "entries"}
              </p>
              <p className="text-sm text-slate-600">
                <span className="block font-semibold text-slate-900">Resume</span>
                {user.resumeUrl ? "Uploaded" : "Not uploaded"}
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                to="/profile?tab=preferences"
                className="rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-amber-50 hover:text-amber-900"
              >
                Work preferences
              </Link>
              <Link
                to="/profile?tab=alerts"
                className="rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-amber-50 hover:text-amber-900"
              >
                Job alerts
              </Link>
            </div>
          </section>
          <div className="mt-6">
            <RecommendedRoles />
          </div>
        </>
      )}
    </div>
  );
};

export default Dashboard;
