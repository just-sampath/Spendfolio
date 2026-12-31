import { MapPin } from 'lucide-react'
import { projectSlice } from '../../../data/queries'
import { dateName, principalLeft, sum } from '../../../domain/math'
import { Add, Empty, Money, Panel, Section } from '../../shared/components/panels'
import { ReadNotice } from '../../shared/components/reading'
import type { ScreenProps } from '../../shared/types'
import { useScreenState } from '../../shared/screen-history'
import { QueryRows } from '../entries/entry-list'
import { useRollupRead } from '../../shared/rollup-read'

export function Projects(p: ScreenProps) {
  const projects = p.data.projects
  const [projectId, setProjectId] = useScreenState('project', '')
  const project = projects.find((item) => item.id === projectId) ?? projects[0]
  // Every month: advances and late refunds fall outside the trip's own dates.
  // One result covers all projects; select only the active project's slice.
  const read = useRollupRead(p.ledger, project ? 'all-project-rollups' : undefined, p.rev, {})
  const totals = project && read.value ? projectSlice(read.value, project.id) : undefined
  return (
    <>
      <Section
        eyebrow="MONEY WITH A PURPOSE"
        title="Trips & projects."
        description="See the complete cost of something, not just the individual transactions."
        action={<Add label="New trip or project" click={() => p.open({ kind: 'project' })} />}
      />
      {!project ? (
        <Panel>
          <Empty
            title="No projects yet"
            description="Give a trip or purchase goal a place of its own, then link relevant entries and EMIs."
          />
        </Panel>
      ) : (
        <>
          <div className="segmented" role="group" aria-label="Select project">
            {projects.map((x) => (
              <button key={x.id} aria-pressed={x.id === project.id} onClick={() => setProjectId(x.id)}>
                {x.name}
              </button>
            ))}
          </div>
          <div className="project-banner" style={{ '--project': project.color } as React.CSSProperties}>
            <div>
              <span className="eyebrow">
                <MapPin size={15} /> {project.kind === 'trip' ? 'TRIP' : 'PROJECT'} · {dateName(project.start)}
                {project.end ? ' – ' + dateName(project.end) : ''}
              </span>
              <h2>{project.name}</h2>
              <p>
                {project.notes ??
                  (project.people.length ? project.people.length + ' people linked' : 'Personal project')}
              </p>
              <div className="avatar-stack">
                {project.people.map((id) => (
                  <span className="avatar" key={id} title={p.data.accounts.find((a) => a.id === id)?.name}>
                    {p.data.accounts.find((a) => a.id === id)?.name.slice(0, 1)}
                  </span>
                ))}
              </div>
            </div>
            <div className="project-banner-amount">
              <span>Total net cost</span>
              {totals ? <Money value={totals.gross - totals.refunded} /> : <strong>—</strong>}
            </div>
          </div>
          <ReadNotice read={read} loading="Working out totals…" updating="Updating totals…" />
          <div className="summary-rail">
            <div>
              <span>Your cost</span>
              <strong>{totals ? <Money value={totals.own} /> : '—'}</strong>
              <small>After your refunds</small>
            </div>
            <div>
              <span>Friends’ share</span>
              <strong>{totals ? <Money value={totals.expected} /> : '—'}</strong>
              <small>After allocated refunds</small>
            </div>
            <div>
              <span>Reimbursed</span>
              <strong>{totals ? <Money value={totals.recovered} /> : '—'}</strong>
              <small>Linked settlements</small>
            </div>
            <div>
              <span>Linked EMI principal left</span>
              <strong>
                <Money value={sum(p.data.plans.filter((x) => x.project === project.id).map(principalLeft))} />
              </strong>
              <small>Already part of card or loan debt</small>
            </div>
          </div>
          <div className="toolbar">
            <Add label="Add project expense" click={() => p.open({ kind: 'entry', project: project.id })} />
            <button className="button secondary" onClick={() => p.open({ kind: 'project', id: project.id })}>
              Edit project
            </button>
            {p.data.plans.some((x) => x.project === project.id) && (
              <button className="button secondary" onClick={() => p.navigate('plans')}>
                View repayment plans
              </button>
            )}
          </div>
          <Panel title="Project activity" eyebrow="LINKED POSTINGS">
            <QueryRows
              ledger={p.ledger}
              rev={p.rev}
              accounts={p.data.accounts}
              categories={p.data.catalog.categories}
              inspect={p.inspect}
              filters={{ project: project.id }}
            />
          </Panel>
        </>
      )}
    </>
  )
}
