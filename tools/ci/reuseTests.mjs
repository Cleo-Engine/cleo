// Release can reuse only full jobs from the trusted development PR for this
// exact merge tree. GitHub provides the job names and outcomes, never a PR artifact.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const names = {
  engine: 'Test engine (full)', studio: 'Test Studio', appkit: 'Test app-kit',
  creator: 'Test Cleo Creator (full)', companion: 'Test the Cleo Companion',
}

export function reusable(run, jobs, { repo, head, tree, number }, now = Date.now()) {
  const age = now - Date.parse(run?.created_at)
  if (!/^[a-f0-9]{40}$/.test(tree) || !/^[a-f0-9]{40}$/.test(head) || !Number.isInteger(number)
    || !(age >= 0 && age < 86400000) || run.path !== '.github/workflows/ci.yml'
    || run.head_repository?.full_name !== repo || run.head_sha !== head || run.head_branch !== 'development'
    || run.event !== 'pull_request' || run.status !== 'completed' || run.conclusion !== 'success'
    || run.run_attempt !== 1) return []
  const passed = name => jobs.some(j => j.name === name && j.conclusion === 'success' && j.status === 'completed')
  if (!passed('CI result')) return []
  return Object.keys(names).filter(key => passed(`Unit tests PR-${number} ${tree} / ${names[key]}`))
}

function check() {
  const { GITHUB_REPOSITORY: repo, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, PR_HEAD: head, PR_NUMBER } = process.env
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const tree = git('rev-parse', 'HEAD^{tree}')
  const api = endpoint => JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/${endpoint}`],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 8 << 20 }))
  const { workflow_runs } = api(`workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=1`)
  const run = workflow_runs[0]
  if (!run || run.conclusion !== 'success' || run.run_attempt !== 1) return
  const { jobs } = api(`runs/${run.id}/attempts/1/jobs?per_page=100`)
  const areas = reusable(run, jobs, { repo, head, tree, number: Number(PR_NUMBER) })
  if (!areas.length) return
  appendFileSync(GITHUB_STEP_SUMMARY, `Reusing full checks from [CI ${run.id}](${run.html_url}) for tree \`${tree}\` — ${areas.join(', ')}\n`)
  appendFileSync(GITHUB_OUTPUT, `reuse=${areas.join(' ')}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { check() } catch { console.warn('Could not verify PR checks. Running full release tests.') }
}
