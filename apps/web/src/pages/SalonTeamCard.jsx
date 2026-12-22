import { customerInitials, titleCaseCustomerName } from "./customerDashboardPresentation.js";

function StaffCard({ member, services, index, disabled, onSelect }) {
  const name = titleCaseCustomerName(member.name);
  const gradient = index % 2 ? "from-violet-500 to-indigo-800" : "from-pink-500 to-purple-800";
  return (
    <button type="button" disabled={disabled} onClick={() => onSelect(member.id)}
      aria-label={`Choose ${name} as preferred staff`}
      className="group grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4 text-left transition duration-200 enabled:hover:border-fuchsia-300/40 enabled:hover:bg-fuchsia-300/[0.06] enabled:hover:shadow-[0_8px_28px_rgba(192,38,211,0.12)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-fuchsia-300 disabled:cursor-wait disabled:opacity-60 motion-safe:enabled:hover:-translate-y-0.5 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-x-4 sm:p-5">
      <span aria-hidden="true" className={`relative grid size-12 place-items-center rounded-full bg-linear-to-br ${gradient} font-semibold tracking-wide text-white ring-1 ring-white/15 sm:size-14`}>
        {customerInitials(name)}
        <span className="absolute right-0 bottom-0 size-3.5 rounded-full border-2 border-[#261633] bg-emerald-400" />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold text-white [overflow-wrap:anywhere]">{name}</span>
        {member.position?.trim() && (
          <span className="mt-0.5 block text-sm text-slate-300 [overflow-wrap:anywhere]">{titleCaseCustomerName(member.position)}</span>
        )}
        {services?.length > 0 && (
          <span className="mt-2.5 flex flex-wrap gap-1.5">
            {services.slice(0, 3).map(service => (
              <span key={service} title={service} className="max-w-full truncate rounded-lg border border-violet-300/10 bg-violet-300/[0.07] px-2 py-1 text-xs text-violet-100">{service}</span>
            ))}
          </span>
        )}
      </span>
      <span aria-hidden="true" className="col-start-2 inline-flex items-center gap-1 text-sm font-semibold text-pink-300 group-hover:text-pink-200 sm:col-start-3">
        Book
        <svg className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 12h16m-6-6 6 6-6 6" />
        </svg>
      </span>
    </button>
  );
}

export default function SalonTeamCard({ salon, team, servicesByMember, disabled, onSelect }) {
  const ready = Array.isArray(team?.activeStaff) && Array.isArray(team?.inactiveStaff);
  const active = ready ? team.activeStaff.filter(person => person.id && person.name?.trim()) : [];
  const inactive = ready ? team.inactiveStaff.filter(person => person.id && person.name?.trim()) : [];
  const count = team?.activeCount ?? active.length;
  const summary = count === 1 ? "1 team member available for booking" : `${count} team members available for booking`;

  return (
    <article className="min-w-0 rounded-3xl border border-white/[0.08] bg-linear-to-br from-[#21102f] via-[#170c23] to-[#11081b] p-4 sm:p-6" aria-live="polite">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-fuchsia-300/15 bg-fuchsia-400/10 text-fuchsia-200">
          <svg aria-hidden="true" className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" />
            <path d="M8.2 8.2 20 20M8.2 15.8 20 4" />
          </svg>
        </span>
        <div className="min-w-0 flex-[1_1_12rem]">
          {salon.name?.trim() && <h3 className="text-lg font-semibold tracking-tight text-white [overflow-wrap:anywhere]">{titleCaseCustomerName(salon.name)}</h3>}
          <p className="mt-0.5 text-sm text-slate-300">
            {ready ? summary : team === undefined ? "Loading team…" : "Team details are unavailable."}
          </p>
        </div>
        {ready && (
          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-300/15 bg-emerald-400/[0.08] px-3 py-1.5 text-xs font-semibold text-emerald-200">
            <span className="size-1.5 rounded-full bg-emerald-400" />{count} Available
          </span>
        )}
      </header>
      {active.length > 0 && (
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          {active.map((member, index) => (
            <StaffCard key={member.id} member={member} index={index} services={servicesByMember.get(member.id)}
              disabled={disabled} onSelect={onSelect} />
          ))}
        </div>
      )}
      {inactive.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-4 text-sm text-slate-400">
          <span className="font-medium">Currently unavailable</span>
          <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs">{inactive.length}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{inactive.map(person => titleCaseCustomerName(person.name)).join(" · ")}</span>
        </div>
      )}
    </article>
  );
}
