# Setsuna Windows Sandbox

`setsuna-sandbox-win.exe` is the native sandbox sidecar used by Setsuna
Desktop. It deliberately has no daemon or Windows service. One executable owns
installation checks, elevated setup, sandboxed process creation, repair, and
uninstall.

The `run-managed` entrypoint also owns ordinary host commands without sandbox
account setup. It inherits the caller's desktop, suppresses the initial console,
and allows application GUI windows. Only restricted `run` commands use a private
desktop. The initial suspended process joins a non-breakaway Job atomically via
`PROC_THREAD_ATTRIBUTE_JOB_LIST`, before it can be resumed. Sandboxed account
creation runs inside this Job through an internal broker, so cancellation cannot
leave a suspended cross-account child outside containment. The launcher preserves
the root exit code and waits for the entire Job
to become empty; runtime/desktop-host supervisor handles terminate the tree if
either owner exits. Background persistence never detaches a command from those
owners. Missing supervision or failed managed startup is an error, not a fallback
to an unmanaged process.

The security boundary is fail-closed:

- two managed local accounts separate offline and online executions; both are
  members of the built-in Users group for the standard Windows runtime baseline
  and of a dedicated Setsuna group for managed root ACLs;
- persistent Windows Filtering Platform (WFP) filters block direct egress
  and non-loopback inbound connections. Only the online account can connect
  to the Setsuna proxy range. Each account runner checks for explicit network
  access denials before starting a shell. Windows Firewall rules add protection
  on enabled profiles. Setsuna leaves the user's profile settings unchanged.
- restricted tokens, per-execution logon SIDs, and policy-scoped capability SIDs
  constrain writes; temporary logon/request ACL entries are revoked after each
  run, while stable readable roots use reusable dedicated-group ACLs; existing
  trees are materialized with pinned, non-recursive per-object updates; external
  junctions/symbolic links fail closed, internal links are not followed, and a
  distinct completion marker is committed only after tree reconciliation; the
  completed-policy hot path validates only root ACL state, while an immutable
  FSCTL process mitigation prevents the restricted process tree from creating
  junctions or symbolic links at runtime;
- a hash-verified, machine-readable but sandbox-nonwritable runner copy removes
  dependencies on the per-user packaged executable ACL;
- a non-breakaway Job Object terminates the whole process tree when the sidecar
  exits, and supervisor handles terminate it when runtime or Electron main dies;
- shared/exclusive lifecycle locks refuse repair or uninstall while jobs are
  active, so identity-scoped firewall rules cannot disappear underneath them;
- policies that cannot be represented by the native provider are rejected
  instead of being run on the host.

V1 protects write integrity and network egress; it is not a confidentiality
boundary equivalent to a VM. Existing host DACLs may still make files readable
to ordinary local users. Processes running outside the sandbox under the
desktop account are trusted: they can rewrite managed DACLs, owners, or marker
ACEs with the same authority as the sandbox manager itself. As in upstream
Codex, Windows compatibility requires
the World SID in the write-restricted compatibility list, so objects already
writable by an explicit Everyone ACE remain writable to the dedicated account.
The token default DACL likewise follows upstream and grants World access so
Windows pipelines and IPC-heavy native tools can initialize. Predictably named
objects created without an explicit security descriptor are therefore not an
isolation boundary between local machine accounts.
Read-only workspaces and protected roots receive an explicit capability
mutation deny that covers the root and normally inherited children, but cannot
override an explicit allow installed directly on a child. Ordinary private
paths remain isolated by the account's first DACL check.
Denied-root/glob policies, non-NTFS paths, UNC paths, and absent protected child
names are rejected or documented as unsupported in
`docs/designs/current/windows-native-sandbox.md`. Upstream proxies are also rejected:
only direct egress can bind the validated DNS result to the outbound socket.

The Windows implementation takes design cues from OpenAI Codex's Apache-2.0
licensed `windows-sandbox-rs` package. Setsuna keeps an intentionally smaller,
single-binary implementation and its own versioned protocol.

## Development

The locked dependency graph requires Rust/Cargo 1.85 or newer.

Run the repository scripts from its root on Windows x64:

```powershell
pnpm test:windows-sandbox
pnpm build:windows-sandbox
pnpm test:integration packages/desktop-runtime/test/integration/adapters/tool/managed-shell.windows.test.ts
```

A successful build does not replace the Windows integration tests. Account, ACL, firewall, cancellation, and network tests must
run on a disposable Windows CI host.
