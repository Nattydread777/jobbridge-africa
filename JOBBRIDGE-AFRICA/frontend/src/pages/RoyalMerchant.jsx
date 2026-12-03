import { Link } from "react-router-dom";
import PageBreadcrumb from "../components/PageBreadcrumb";

const RoyalMerchant = () => (
  <main className="mx-auto max-w-5xl px-4 py-10 text-slate-800 sm:px-6">
    <PageBreadcrumb />

    <header className="rounded-3xl bg-[#0f172a] p-8 text-white md:p-12">
      <p className="inline-flex rounded-full border border-[#eab308]/40 bg-[#eab308]/10 px-4 py-2 text-sm font-bold text-[#facc15]">
        Cooperative education partnership
      </p>
      <h1 className="mt-5 text-4xl font-black md:text-5xl">
        Royal Merchant Multi-Purpose Co-operative Society Limited, Ughelli
      </h1>
      <p className="mt-4 max-w-3xl text-lg leading-7 text-slate-200">
        Exploring responsible education-financing pathways for African talent with JobBridge Africa.
      </p>
      <p className="mt-6 inline-flex rounded-xl bg-[#eab308] px-4 py-3 font-extrabold text-[#0f172a]" role="status">
        Coming Soon — Research &amp; Model Design Phase
      </p>
      <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">
        Study Now, Pay Later (SNPL) financing is not active. Applications and funding are not currently available.
      </p>
    </header>

    <section className="mt-8 rounded-2xl border border-[#eab308]/50 bg-[#fffbeb] p-6 md:p-8">
      <p className="text-sm font-bold uppercase tracking-[0.12em] text-[#a16207]">A measured approach to SNPL</p>
      <h2 className="mt-2 text-2xl font-bold text-[#0f172a]">Build carefully. Scale responsibly.</h2>
      <p className="mt-3 leading-7 text-slate-700">
        Cross-border and education-financing models for African talent need careful economic and governance validation before launch. JobBridge Africa and the cooperative are starting small and studying proven frameworks first, so any future model can scale responsibly over time.
      </p>
    </section>

    <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm md:p-8">
      <h2 className="text-2xl font-bold text-[#0f172a]">Planned sponsorship tracks</h2>
      <p className="mt-2 leading-7 text-slate-600">If and when the model launches, the two planned areas of sponsorship are:</p>
      <ol className="mt-5 grid gap-4 md:grid-cols-2">
        <li className="rounded-xl border border-slate-200 p-5">
          <span className="text-sm font-extrabold text-[#a16207]">01</span>
          <h3 className="mt-2 font-bold text-[#0f172a]">Practical, employment-focused programs</h3>
          <p className="mt-2 leading-6 text-slate-600">Short programs designed to prepare learners with practical skills for real roles.</p>
        </li>
        <li className="rounded-xl border border-slate-200 p-5">
          <span className="text-sm font-extrabold text-[#a16207]">02</span>
          <h3 className="mt-2 font-bold text-[#0f172a]">High-demand Master’s degrees</h3>
          <p className="mt-2 leading-6 text-slate-600">Selected postgraduate programs in fields with strong demand for skilled talent.</p>
        </li>
      </ol>
    </section>

    <section className="mt-8 rounded-2xl bg-[#0f172a] p-6 text-white md:p-8">
      <h2 className="text-2xl font-bold">Who may access it if launched?</h2>
      <p className="mt-3 leading-7 text-slate-200">
        The planned model is intended to be open to both non-members and cooperative members. Active cooperative members who maintain savings or funds with the society are planned to receive faster, priority processing. Final eligibility, terms, and safeguards would be confirmed through the validated model before any launch; priority processing would not guarantee sponsorship or approval.
      </p>
    </section>

    <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 md:p-8">
      <h2 className="text-2xl font-bold text-[#0f172a]">Cooperative registration and meeting hub</h2>
      <dl className="mt-5 grid gap-5 sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-slate-500">Registered name</dt>
          <dd className="mt-1 font-bold text-slate-900">Royal Merchant Multi-Purpose Co-operative Society Limited, Ughelli</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-500">Registration number</dt>
          <dd className="mt-1 font-bold text-slate-900">45722</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-500">Registration</dt>
          <dd className="mt-1 leading-6 text-slate-700">January 9, 2023, in Asaba under Section 5(1) of the Nigeria Co-operative Societies Act, Cap. N98, LFN 2004. Registered in Ughelli, Delta State.</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-500">Location &amp; meeting hub</dt>
          <dd className="mt-1 leading-6 text-slate-700">Kodenese Ltd ICT Academy, 154 Isoko Road by NNPC Roundabout, Ughelli, Delta State, Nigeria</dd>
        </div>
      </dl>
    </section>

    <p className="mt-8 rounded-xl border border-[#d97706]/30 bg-orange-50 p-5 leading-7 text-slate-800">
      <strong>Important:</strong> SNPL is in research and model design. No SNPL applications, sponsorship approvals, or financing are currently available. Any future program will depend on validated economics, governance, eligibility, and published terms.
    </p>

    <div className="mt-8 flex flex-wrap gap-3">
      <Link to="/contact?subject=Royal%20Merchant%20partnership" className="rounded-xl bg-[#d97706] px-5 py-3 font-bold text-white hover:bg-[#b45309]">
        Contact JobBridge Africa
      </Link>
      <Link to="/jobs" className="rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-800 hover:bg-white">
        Browse jobs
      </Link>
    </div>
  </main>
);

export default RoyalMerchant;
