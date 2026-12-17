/** The same authenticated owner view serves a desktop tab and the Android WebView. */
import { useCallback, useEffect, useState } from 'react'
import { IconAgentPresetOutlineRegular, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Reviewer, ReviewSettings, ReviewState, ReviewModel } from '@deepseek-ai/dsh-api-session-controller/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import css from './ReviewPanel.module.css'

type Command = (id: SessionId, request: object, signal?: AbortSignal) => Promise<string>
type Props = PropsRuntime<'conversation.hero.options'> & { exchange: Command }
interface Response { state?: ReviewState; error?: string; models?: ReviewModel[] }
const labels = { codex: 'Codex', antigravity: 'Antigravity' }
const roles = { plan: '계획', implement: '구현', review: '검증', final: '최종 검토' }
const statuses = {
  running: '작업 중', error: '오류', cancelled: '중지됨', answered: '답변 완료',
  pass: '검증 통과', changes: '수정 필요', inconclusive: '확인 필요',
}
const both: Reviewer[] = ['codex', 'antigravity']

/**
 * Keep the entry available on compact conversation headers.
 * @param props - current Session identity, access check and owner command.
 * @returns a button with an independent panel for this conversation.
 */
export function ReviewButton({ sessionId, useAccess, exchange }: Props) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  if (!useAccess('review/exchange')) return null
  return (
    <>
      <button type="button" className={css.trigger} title="에이전트 협업" aria-label="에이전트 협업" onClick={() => { setOpen(true) }}>
        <IconAgentPresetOutlineRegular size={16} /><span>협업</span>
      </button>
      {open && <ReviewPanel key={sessionId} id={sessionId} exchange={exchange} close={close} />}
    </>
  )
}

/**
 * Store drafts separately from Host snapshots so a running result cannot overwrite a pending choice.
 * @param props - the current owner Session, remote command and close action.
 * @returns the collaboration settings and result history.
 */
export function ReviewPanel({ id, exchange, close }: { id: SessionId; exchange: Command; close: () => void }) {
  const [state, setState] = useState<ReviewState>()
  const [tab, setTab] = useState<Reviewer | 'history'>('codex')
  const [models, setModels] = useState<Partial<Record<Reviewer, ReviewModel[]>>>({})
  const [modelError, setModelError] = useState('')
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [note, setNote] = useState('')
  const running = state?.entries.some(e => e.status === 'running') ?? false
  const locked = busy || running
  const selected = tab === 'history' ? undefined : state?.settings[tab]
  const catalog = tab === 'history' ? undefined : models[tab]
  const model = catalog?.find(m => m.id === selected?.model)
  const valid = !!model && selected !== undefined && Object.hasOwn(model.levels, selected.effort)
  const review = selected?.role === 'review' || selected?.role === 'final'

  useEffect(() => {
    if (state && !running) return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      exchange(id, { action: 'state' }, abort.signal).then((raw) => {
        if (abort.signal.aborted) return
        const data = JSON.parse(raw) as Response
        if (data.state) setState(data.state)
        else setError(data.error ?? '대화를 열 수 없습니다.')
      }).catch(() => { if (!abort.signal.aborted) setError('연결이 끊겼습니다. 패널을 다시 열어 주세요.') })
    }, state ? 1800 : 0)
    return () => { clearTimeout(timer); abort.abort() }
  }, [id, exchange, state, running])

  useEffect(() => {
    if (tab === 'history' || catalog || running) return
    const abort = new AbortController()
    setModelError('')
    exchange(id, { action: 'models', provider: tab }, abort.signal).then((raw) => {
      if (abort.signal.aborted) return
      const data = JSON.parse(raw) as Response
      if (data.models?.length) setModels(prev => ({ ...prev, [tab]: data.models }))
      else setModelError(data.error ?? '사용할 수 있는 모델이 없습니다.')
    }).catch(() => { if (!abort.signal.aborted) setModelError('모델을 불러오지 못했습니다.') })
    return () => { abort.abort() }
  }, [id, exchange, tab, catalog, running, reload])

  function edit(patch: Partial<ReviewSettings>) {
    if (!state || !selected || tab === 'history') return
    setState({ ...state, settings: { ...state.settings, [tab]: { ...selected, ...patch } } })
    setDirty(true)
    setNote('')
  }
  async function command(request: object, success: string, history = false) {
    if (busy || !state) return
    setBusy(true)
    setError('')
    setNote('')
    try {
      const response = JSON.parse(await exchange(id, request)) as Response
      if (!response.state) { setError(response.error ?? '요청을 처리하지 못했습니다.'); return }
      setState(response.state)
      setDirty(false)
      setNote(success)
      if (history) { setTab('history'); setQuestion('') }
    } catch { setError('연결 상태를 확인하세요. 중복 요청 전에 기록을 확인해 주세요.') }
    finally { setBusy(false) }
  }
  function start(provider: Reviewer | 'both') {
    if (!state) return
    const targets = provider === 'both' ? both : [provider]
    const names = targets.map(p => labels[p]).join(' · ')
    const writing = targets.some(p => state.settings[p].permission === 'workspace')
    const warning = writing ? ' 선택한 모델이 작업 공간 파일을 수정할 수 있습니다.' : ''
    if (window.confirm(names + '에 최근 요청과 답변을 보내고 이 작업 공간에서 실행할까요?' + warning)) {
      void command({ action: 'start', provider, question, revision: state.revision }, '요청을 보냈습니다.', true)
    }
  }
  const paired = state?.settings.codex.model && state.settings.antigravity.model
    && both.every(key => state.settings[key].permission === 'read')
  return (
    <Modal open onClose={close} title="에이전트 협업" closeLabel="닫기" className={css.dialog ?? ''} contentClassName={css.body ?? ''}>
      <div className={css.tabs}>
        {both.map(p => <button key={p} type="button" aria-pressed={tab === p} onClick={() => { setTab(p) }}>{labels[p]}</button>)}
        <button type="button" aria-pressed={tab === 'history'} onClick={() => { setTab('history') }}>
          {running ? '진행 중' : '결과'} {state?.entries.length || ''}
        </button>
      </div>
      {error && <p role="alert" className={css.error}>{error}</p>}
      {note && <p role="status" className={css.muted}>{note}</p>}
      {!state && !error && <p role="status">대화를 불러오는 중…</p>}
      {state && selected && tab !== 'history' && (
        <div className={css.fields}>
          <div className={css.line}>
            <span>{state.threads[tab] ? '기존 대화 이어가기' : '첫 요청에서 새 대화 생성'}</span>
            {state.threads[tab] && <button type="button" className={css.link} disabled={locked || dirty} onClick={() => {
              if (window.confirm('연결만 해제하고 다음 요청부터 새 대화를 시작할까요? 기존 기록은 유지됩니다.')) {
                void command({ action: 'reset', provider: tab, revision: state.revision }, '다음 요청부터 새 대화를 만듭니다.')
              }
            }}>새 대화로 전환</button>}
          </div>
          <label>모델
            <select value={selected.model} disabled={locked || !catalog} onChange={(e) => {
              const next = catalog?.find(m => m.id === e.target.value)
              if (!next) return
              const effort = Object.hasOwn(next.levels, 'high') ? 'high' : Object.keys(next.levels)[0] ?? ''
              edit({ model: next.id, effort })
            }}>
              {!model && <option value={selected.model} disabled>{selected.model || (catalog ? '모델 선택' : '목록 확인 중…')}</option>}
              {catalog?.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
            </select>
          </label>
          {modelError && <div className={css.error}>{modelError} <button type="button" className={css.link}
            onClick={() => { setReload(v => v + 1) }}>다시 시도</button></div>}
          <div className={css.pair}>
            <label>추론 강도
              <select value={selected.effort} disabled={locked || !model} onChange={(e) => { edit({ effort: e.target.value }) }}>
                {!valid && <option value={selected.effort} disabled>선택</option>}
                {model && Object.keys(model.levels).map(key => <option key={key} value={key}>{key || '모델 기본값'}</option>)}
              </select>
            </label>
            <label>역할
              <select value={selected.role} disabled={locked} onChange={(e) => {
                edit({ role: e.target.value as ReviewSettings['role'], permission: 'read', automatic: false })
              }}>
                {Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
          <label>작업 공간 권한
            <select value={selected.permission} disabled={locked || selected.role !== 'implement'}
              onChange={(e) => { edit({ permission: e.target.value as ReviewSettings['permission'] }) }}>
              <option value="read">읽기 전용</option>
              <option value="workspace">작업 공간 수정</option>
            </select>
          </label>
          <label>담당 지시
            <textarea rows={2} maxLength={2000} disabled={locked} value={selected.instruction}
              placeholder="예외 처리와 회귀 위험을 집중적으로 확인해 줘" onChange={(e) => { edit({ instruction: e.target.value }) }} />
          </label>
          {review && <label className={css.check}>
            <input type="checkbox" disabled={locked || !valid} checked={selected.automatic}
              onChange={(e) => { edit({ automatic: e.target.checked }) }} />
            답변이 끝날 때마다 {labels[tab]}에 자동 검증 요청
          </label>}
          {both.some(p => state.settings[p].automatic) && <label className={css.check}>
            <input type="checkbox" disabled={locked} checked={state.feedback} onChange={(e) => {
              setDirty(true); setState({ ...state, feedback: e.target.checked })
            }} />
            수정이 필요하면 현재 하네스에 한 번만 전달
          </label>}
          <p className={css.muted}>최근 요청과 답변의 텍스트를 선택한 서비스에 보냅니다. 모델은 작업 공간을 읽으며 구독 사용량이 차감될 수 있습니다.</p>
          <button type="button" className={css.secondary} disabled={!dirty || locked || !valid} onClick={() => {
            void command({ action: 'save', settings: state.settings, feedback: state.feedback, revision: state.revision }, '이 대화의 설정을 저장했습니다.')
          }}>{dirty ? '이 대화에 설정 저장' : '설정 저장'}</button>
          <label>이번 요청
            <textarea value={question} rows={2} maxLength={6000} placeholder="비워 두면 최근 답변을 기준으로 실행합니다."
              onChange={(e) => { setQuestion(e.target.value) }} />
          </label>
          <div className={css.line}>
            <button type="button" className={css.primary} disabled={locked || dirty || !valid}
              onClick={() => { start(tab) }}>{labels[tab]}에 요청</button>
            {paired && <button type="button" className={css.secondary} disabled={locked || dirty || !valid}
              onClick={() => { start('both') }}>둘 다 요청</button>}
          </div>
        </div>
      )}
      {state && tab === 'history' && <div className={css.fields}>
        {!state.entries.length && <p className={css.muted}>이 대화에서 요청한 작업과 검토 결과가 여기에 표시됩니다.</p>}
        {state.entries.map(entry => (
          <article className={css.result} key={entry.id}>
            <div className={css.line}><strong>{labels[entry.provider]} · {roles[entry.settings.role]}</strong>
              <span className={css.status} data-state={entry.status}>{statuses[entry.status]}</span></div>
            <div className={css.muted}>{entry.settings.model} · {entry.settings.effort || '기본'} · {new Date(entry.time).toLocaleString('ko-KR')}</div>
            {entry.request && <p className={css.request}>{entry.request}</p>}
            <div className={css.answer}>{entry.text}</div>
            {entry.status === 'running' && <button type="button" className={css.secondary} disabled={busy}
              onClick={() => { void command({ action: 'cancel', id: entry.id }, '이번 협업 요청을 중지했습니다.') }}>협업 요청 중지</button>}
            {['pass', 'changes', 'answered', 'inconclusive'].includes(entry.status) && <button type="button" className={css.secondary}
              disabled={locked || dirty || entry.delivered} onClick={() => {
                if (window.confirm('이 답변을 하네스 대화에 보내 검토와 수정을 요청할까요?')) {
                  void command({ action: 'deliver', id: entry.id }, '하네스에 전달했습니다.')
                }
              }}>{entry.delivered ? '전달 완료' : '하네스에 전달'}</button>}
          </article>
        ))}
      </div>}
    </Modal>
  )
}
