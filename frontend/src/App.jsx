import { useCallback, useEffect, useMemo, useState } from 'react';
import io from 'socket.io-client';
import { Check, Copy, Search, X } from 'lucide-react';
import {
  fetchIssues,
  fetchIssueDetails,
  updateStatus,
  assignIssue,
  retryJiraSync,
  fetchDevelopers,
  createDeveloper,
  deleteDeveloper,
} from './api';
import './App.css';

const SOCKET_SERVER_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:2000';
const STATUSES = ['', 'UNRESOLVED', 'IN_PROGRESS', 'RESOLVED'];

const formatDate = (date) => {
  if (!date) return '—';
  const parsedDate = new Date(date);
  return Number.isNaN(parsedDate.getTime())
    ? '—'
    : parsedDate.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};

const assigneeIdOf = (issue) => {
  const value = issue?.assigneeId;
  if (!value) return '';
  return typeof value === 'string' ? value : value._id || '';
};

export default function App() {
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIssue, setSelectedIssue] = useState(null);
  const [issueDetails, setIssueDetails] = useState(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [error, setError] = useState('');
  const [detailsError, setDetailsError] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [assigningIssueId, setAssigningIssueId] = useState('');
  const [copied, setCopied] = useState(false);

  const [developers, setDevelopers] = useState([]);
  const [developersLoading, setDevelopersLoading] = useState(true);
  const [showDevelopers, setShowDevelopers] = useState(false);
  const [developerForm, setDeveloperForm] = useState({ name: '', email: '', jiraAccountId: '' });
  const [developerError, setDeveloperError] = useState('');
  const [savingDeveloper, setSavingDeveloper] = useState(false);

  const loadIssues = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchIssues();
      if (!res.success) throw new Error('The issue service returned an unsuccessful response.');
      setIssues(res.data);
    } catch (err) {
      console.error('Failed to load issues:', err);
      setError('Could not load issues. Check that the ErrorPulse API is running.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchIssues()
      .then((res) => {
        if (!res.success) throw new Error('The issue service returned an unsuccessful response.');
        setIssues(res.data);
      })
      .catch((err) => {
        console.error('Failed to load issues:', err);
        setError('Could not load issues. Check that the ErrorPulse API is running.');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchDevelopers()
      .then((res) => {
        if (!res.success) throw new Error('The developer service returned an unsuccessful response.');
        setDevelopers(res.data || []);
      })
      .catch((err) => console.error('Failed to load developers:', err))
      .finally(() => setDevelopersLoading(false));
  }, []);

  useEffect(() => {
    const socket = io(SOCKET_SERVER_URL);

    socket.on('connect', () => loadIssues());
    socket.on('new_error_event', loadIssues);
    socket.on('issue_updated', loadIssues);
    socket.on('issue_status_changed', loadIssues);

    const mergeIssue = (issueId, changes) =>
      (item) => (item && item._id === issueId ? { ...item, ...changes } : item);

    socket.on('issue_assigned', (payload) => {
      if (!payload?.issueId) return;
      const { issueId, ...changes } = payload;
      setIssues((current) => current.map(mergeIssue(issueId, changes)));
      setSelectedIssue((current) => mergeIssue(issueId, changes)(current));
      setIssueDetails((current) =>
        current ? { ...current, issue: mergeIssue(issueId, changes)(current.issue) } : current,
      );
    });

    socket.on('issue_jira_synced', (payload) => {
      if (!payload?.issueId) return;
      const { issueId, ...changes } = payload;
      setIssues((current) => current.map(mergeIssue(issueId, changes)));
      setSelectedIssue((current) => mergeIssue(issueId, changes)(current));
      setIssueDetails((current) =>
        current ? { ...current, issue: mergeIssue(issueId, changes)(current.issue) } : current,
      );
    });

    return () => socket.disconnect();
  }, [loadIssues]);

  const handleSelectIssue = (issue) => {
    setSelectedIssue(issue);
    setLoadingDetails(true);
    setDetailsError('');
    setIssueDetails(null);
  };

  const selectedIssueId = selectedIssue?._id;
  useEffect(() => {
    if (!selectedIssueId) return undefined;
    let active = true;
    fetchIssueDetails(selectedIssueId)
      .then((res) => {
        if (!active) return;
        if (!res.success) throw new Error('The issue service returned an unsuccessful response.');
        setIssueDetails(res.data);
      })
      .catch((err) => {
        if (!active) return;
        console.error('Failed to load issue details:', err);
        setDetailsError('Could not load the issue details. Please close and reopen this issue.');
      })
      .finally(() => {
        if (active) setLoadingDetails(false);
      });
    return () => {
      active = false;
    };
  }, [selectedIssueId]);

  useEffect(() => {
    if (!selectedIssue && !showDevelopers) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (showDevelopers) setShowDevelopers(false);
        else setSelectedIssue(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedIssue, showDevelopers]);

  const visibleIssues = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return issues.filter((issue) => {
      const matchesStatus = !filterStatus || issue.status === filterStatus;
      const matchesQuery = !query || issue.title?.toLowerCase().includes(query);
      return matchesStatus && matchesQuery;
    });
  }, [filterStatus, issues, searchQuery]);

  const counts = useMemo(
    () => ({
      total: issues.length,
      UNRESOLVED: issues.filter((issue) => issue.status === 'UNRESOLVED').length,
      IN_PROGRESS: issues.filter((issue) => issue.status === 'IN_PROGRESS').length,
      RESOLVED: issues.filter((issue) => issue.status === 'RESOLVED').length,
    }),
    [issues],
  );

  const applyIssueUpdate = useCallback((updated) => {
    if (!updated?._id) return;
    const merge = (item) => (item && item._id === updated._id ? { ...item, ...updated } : item);
    setIssues((current) => current.map(merge));
    setSelectedIssue((current) => merge(current));
    setIssueDetails((current) => (current ? { ...current, issue: merge(current.issue) } : current));
  }, []);

  const handleStatusChange = async (issueId, newStatus) => {
    setUpdatingStatus(true);
    setError('');
    try {
      const res = await updateStatus(issueId, newStatus);
      if (res.success === false) throw new Error('The issue service did not update the status.');
      setIssues((currentIssues) =>
        currentIssues.map((issue) =>
          issue._id === issueId ? { ...issue, status: newStatus } : issue,
        ),
      );
      setSelectedIssue((currentIssue) =>
        currentIssue?._id === issueId ? { ...currentIssue, status: newStatus } : currentIssue,
      );
    } catch (err) {
      console.error('Failed to update status:', err);
      setError('Status could not be updated. Please try again.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleAssign = async (issueId, assigneeId) => {
    setAssigningIssueId(issueId);
    setError('');
    try {
      const res = await assignIssue(issueId, assigneeId);
      if (!res.success) throw new Error('The issue service did not update the assignee.');
      applyIssueUpdate(res.data);
    } catch (err) {
      console.error('Failed to assign issue:', err);
      setError(err?.response?.data?.error || 'Could not update the assignee. Please try again.');
    } finally {
      setAssigningIssueId('');
    }
  };

  const handleRetryJira = async (issueId) => {
    setAssigningIssueId(issueId);
    setError('');
    try {
      const res = await retryJiraSync(issueId);
      if (!res.success) throw new Error('The issue service did not retry the Jira sync.');
      applyIssueUpdate(res.data);
    } catch (err) {
      console.error('Failed to retry Jira sync:', err);
      setError(err?.response?.data?.error || 'Could not retry the Jira sync. Please try again.');
    } finally {
      setAssigningIssueId('');
    }
  };

  const handleAddDeveloper = async (event) => {
    event.preventDefault();
    if (!developerForm.name.trim() || !developerForm.email.trim()) {
      setDeveloperError('Name and email are required.');
      return;
    }
    setSavingDeveloper(true);
    setDeveloperError('');
    try {
      const res = await createDeveloper({
        name: developerForm.name.trim(),
        email: developerForm.email.trim(),
        jiraAccountId: developerForm.jiraAccountId.trim() || null,
      });
      if (!res.success) throw new Error('Could not add developer.');
      setDevelopers((current) =>
        [...current, res.data].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setDeveloperForm({ name: '', email: '', jiraAccountId: '' });
    } catch (err) {
      console.error('Failed to add developer:', err);
      setDeveloperError(err?.response?.data?.error || 'Could not add developer.');
    } finally {
      setSavingDeveloper(false);
    }
  };

  const handleDeleteDeveloper = async (developer) => {
    if (!window.confirm(`Remove ${developer.name}? Their issues will be unassigned.`)) return;
    setDeveloperError('');
    try {
      await deleteDeveloper(developer._id);
      setDevelopers((current) => current.filter((item) => item._id !== developer._id));
      await loadIssues();
    } catch (err) {
      console.error('Failed to remove developer:', err);
      setDeveloperError(err?.response?.data?.error || 'Could not remove developer.');
    }
  };

  const handleCopyTrace = async () => {
    const stackTrace = issueDetails?.issue?.stackTrace;
    if (!stackTrace) return;
    try {
      await navigator.clipboard.writeText(stackTrace);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Failed to copy stack trace:', err);
      setDetailsError('Clipboard access was blocked. Copy the stack trace manually.');
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">ErrorPulse</div>
        <div className="topbar-actions">
          <button className="btn" onClick={() => setShowDevelopers(true)}>
            Developers
          </button>
          <button className="btn" onClick={loadIssues} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <main className="page">
        <div className="page-head">
          <h1>Issues</h1>
          <p>Errors from your applications, grouped and ready to triage.</p>
        </div>

        <section className="stats" aria-label="Issue summary">
          <div className="stat"><span>Total</span><strong>{counts.total}</strong></div>
          <div className="stat"><span>Unresolved</span><strong>{counts.UNRESOLVED}</strong></div>
          <div className="stat"><span>In progress</span><strong>{counts.IN_PROGRESS}</strong></div>
          <div className="stat"><span>Resolved</span><strong>{counts.RESOLVED}</strong></div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div className="filters">
              {STATUSES.map((status) => (
                <button
                  key={status || 'all'}
                  onClick={() => setFilterStatus(status)}
                  className={`filter ${filterStatus === status ? 'active' : ''}`}
                >
                  {status === '' ? 'All' : status.toLowerCase().replace('_', ' ')}
                </button>
              ))}
            </div>
            <label className="search">
              <Search size={15} />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search issues"
                aria-label="Search issues"
              />
              {searchQuery && (
                <button className="clear" onClick={() => setSearchQuery('')} aria-label="Clear search">
                  <X size={13} />
                </button>
              )}
            </label>
          </div>

          {error && (
            <div className="alert" role="alert">
              <span>{error}</span>
              <button onClick={loadIssues}>Retry</button>
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Status</th>
                  <th>Assignee</th>
                  <th>Occurrences</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan="5" className="empty">Loading issues…</td></tr>
                ) : visibleIssues.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="empty">
                      {error
                        ? 'Issues are unavailable.'
                        : searchQuery
                          ? 'No issues match your search.'
                          : 'No issues yet.'}
                    </td>
                  </tr>
                ) : visibleIssues.map((issue) => (
                  <tr key={issue._id} onClick={() => handleSelectIssue(issue)}>
                    <td>
                      <button
                        className="issue-link"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleSelectIssue(issue);
                        }}
                      >
                        <span className="issue-title">{issue.title}</span>
                        <span className="issue-id">#{String(issue._id).slice(-8)}</span>
                      </button>
                    </td>
                    <td><StatusBadge status={issue.status} /></td>
                    <td><AssigneeChip assignee={issue.assigneeId} /></td>
                    <td>{issue.count}</td>
                    <td className="muted">{formatDate(issue.lastSeen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!loading && visibleIssues.length > 0 && (
            <div className="panel-foot">
              Showing {visibleIssues.length} of {counts.total} issues
            </div>
          )}
        </section>
      </main>

      {selectedIssue && (
        <div
          className="overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedIssue(null);
          }}
        >
          <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
            <header className="drawer-head">
              <div>
                <h2 id="drawer-title">{selectedIssue.title}</h2>
                <p className="muted">
                  #{String(selectedIssue._id).slice(-8)} · {selectedIssue.count} occurrence
                  {selectedIssue.count === 1 ? '' : 's'}
                </p>
              </div>
              <button className="btn icon" onClick={() => setSelectedIssue(null)} aria-label="Close">
                <X size={16} />
              </button>
            </header>

            <div className="drawer-body">
              <div className="field">
                <span className="label">Status</span>
                <div className="status-options">
                  {STATUSES.slice(1).map((status) => (
                    <button
                      key={status}
                      disabled={updatingStatus || selectedIssue.status === status}
                      onClick={() => handleStatusChange(selectedIssue._id, status)}
                      className={`status-btn ${selectedIssue.status === status ? 'active' : ''}`}
                    >
                      {status.toLowerCase().replace('_', ' ')}
                    </button>
                  ))}
                  {updatingStatus && <span className="muted small">Saving…</span>}
                </div>
              </div>

              <div className="field">
                <span className="label">Assigned developer</span>
                <div className="assign-row">
                  <select
                    value={assigneeIdOf(selectedIssue)}
                    onChange={(event) => handleAssign(selectedIssue._id, event.target.value || null)}
                    disabled={assigningIssueId === selectedIssue._id || developersLoading}
                    aria-label="Assign developer"
                  >
                    <option value="">Unassigned</option>
                    {developers.map((developer) => (
                      <option key={developer._id} value={developer._id}>
                        {developer.name}{developer.jiraAccountId ? '' : ' (no Jira ID)'}
                      </option>
                    ))}
                  </select>
                  <button className="btn small" onClick={() => setShowDevelopers(true)}>
                    Manage
                  </button>
                </div>
                {!developers.length && (
                  <p className="hint">Add a developer to enable assignment and Jira sync.</p>
                )}
                {selectedIssue.assigneeId && (
                  <div className="jira-row">
                    <span className="muted">Jira:</span>
                    {selectedIssue.jiraIssueKey ? (
                      <a href={selectedIssue.jiraIssueUrl} target="_blank" rel="noreferrer">
                        {selectedIssue.jiraIssueKey}
                      </a>
                    ) : (
                      <span className="muted">not linked</span>
                    )}
                    <JiraStatus
                      status={selectedIssue.jiraSyncStatus}
                      error={selectedIssue.jiraLastError}
                      onRetry={() => handleRetryJira(selectedIssue._id)}
                    />
                  </div>
                )}
              </div>

              {detailsError && <div className="alert" role="alert">{detailsError}</div>}

              {loadingDetails ? (
                <p className="muted">Loading details…</p>
              ) : issueDetails && (
                <>
                  <section className="section">
                    <div className="section-head">
                      <h3>Stack trace</h3>
                      <button
                        className="btn small"
                        onClick={handleCopyTrace}
                        disabled={!issueDetails.issue?.stackTrace}
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre>{issueDetails.issue?.stackTrace || 'No stack trace was provided.'}</pre>
                  </section>

                  <section className="section">
                    <h3>Recent occurrences</h3>
                    {issueDetails.events?.length ? (
                      issueDetails.events.map((event, index) => (
                        <div className="event" key={event._id || `${event.createdAt}-${index}`}>
                          <div className="event-main">
                            {event.httpMethod || 'UNKNOWN'} {event.route || 'N/A'}
                          </div>
                          <div className="muted small">
                            {formatDate(event.createdAt)} · {event.headers?.['user-agent'] || 'unknown agent'}
                          </div>
                        </div>
                      ))
                    ) : (
                      <p className="muted small">No occurrence history available.</p>
                    )}
                  </section>
                </>
              )}
            </div>
          </aside>
        </div>
      )}

      {showDevelopers && (
        <div
          className="overlay center"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowDevelopers(false);
          }}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="developers-title">
            <header className="modal-head">
              <h2 id="developers-title">Developers</h2>
              <button className="btn icon" onClick={() => setShowDevelopers(false)} aria-label="Close">
                <X size={16} />
              </button>
            </header>

            <div className="modal-body">
              <form className="form" onSubmit={handleAddDeveloper}>
                <div className="form-grid">
                  <label>
                    <span>Name</span>
                    <input
                      value={developerForm.name}
                      onChange={(event) => setDeveloperForm((current) => ({ ...current, name: event.target.value }))}
                      placeholder="Ada Lovelace"
                      autoComplete="name"
                    />
                  </label>
                  <label>
                    <span>Email</span>
                    <input
                      type="email"
                      value={developerForm.email}
                      onChange={(event) => setDeveloperForm((current) => ({ ...current, email: event.target.value }))}
                      placeholder="ada@company.com"
                      autoComplete="email"
                    />
                  </label>
                </div>
                <label>
                  <span>Jira account ID</span>
                  <input
                    value={developerForm.jiraAccountId}
                    onChange={(event) => setDeveloperForm((current) => ({ ...current, jiraAccountId: event.target.value }))}
                    placeholder="5b10ac8d82e05b22cc7d4ef5"
                  />
                </label>
                <p className="hint">
                  Find this in Jira under your profile. Required for Jira assignment.
                </p>
                {developerError && <div className="alert" role="alert">{developerError}</div>}
                <div>
                  <button className="btn primary" type="submit" disabled={savingDeveloper}>
                    {savingDeveloper ? 'Adding…' : 'Add developer'}
                  </button>
                </div>
              </form>

              <div className="dev-list">
                {developersLoading ? (
                  <p className="muted small">Loading developers…</p>
                ) : developers.length === 0 ? (
                  <p className="muted small">No developers yet. Add one above.</p>
                ) : developers.map((developer) => (
                  <div className="dev-row" key={developer._id}>
                    <div className="dev-info">
                      <strong>{developer.name}</strong>
                      <span className="muted">{developer.email}</span>
                    </div>
                    <span className={`dev-jira ${developer.jiraAccountId ? 'linked' : ''}`}>
                      {developer.jiraAccountId ? 'Jira linked' : 'No Jira ID'}
                    </span>
                    <button
                      className="btn small danger"
                      onClick={() => handleDeleteDeveloper(developer)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }) {
  const statusClass = status?.toLowerCase().replace('_', '-') || 'unknown';
  return <span className={`badge ${statusClass}`}>{status?.toLowerCase().replace('_', ' ') || 'unknown'}</span>;
}

function AssigneeChip({ assignee }) {
  const name = assignee && typeof assignee === 'object' ? assignee.name : null;
  return <span className={`assignee ${name ? '' : 'none'}`}>{name || 'Unassigned'}</span>;
}

function JiraStatus({ status, error, onRetry }) {
  if (!status || status === 'NONE') return null;
  if (status === 'SYNCED') return <span className="jira-status synced">Synced</span>;
  if (status === 'FAILED') {
    return (
      <span className="jira-status failed" title={error || 'Jira sync failed'}>
        Failed
        <button type="button" onClick={onRetry}>Retry</button>
      </span>
    );
  }
  return <span className="jira-status pending">Syncing…</span>;
}
