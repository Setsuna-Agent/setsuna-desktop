import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { SettingsViewUi } from '@setsuna-desktop/renderer-contracts/settings';
import { useSettingsPageNavigation } from '@setsuna-desktop/renderer-ui';
import { ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { isBuiltinCollaborationRole, type CollaborationAgentRole } from '../contracts/index.js';
import type { CollaborationClient } from './client.js';
import { CollaborationRoleDialog } from './CollaborationRoleDialog.js';
import { translateCollaborationRoleName } from './messages.js';
import { useCollaborationSettings } from './useCollaborationSettings.js';
import { AgentAvatar } from './AgentAvatar.js';
import './collaboration-settings.css';

const NEW_ROLE_DEFAULTS: Omit<CollaborationAgentRole, 'name'> = {
  description: '', instructions: '', model: null, reasoningEffort: null,
};

export function CollaborationSettingsView({ client, translate: t, ui }: Readonly<{
  client: Pick<CollaborationClient, 'readSettings' | 'updateSettings'>;
  translate: RendererTranslate;
  ui: SettingsViewUi;
}>) {
  const { state, saving, error, save } = useCollaborationSettings(client);
  const { path, navigate } = useSettingsPageNavigation();
  const [newRole, setNewRole] = useState<CollaborationAgentRole | null>(null);
  const settings = state?.settings;
  const models = state?.availableModels ?? [];
  const builtinRoles: CollaborationAgentRole[] = [];
  const customRoles: CollaborationAgentRole[] = [];
  for (const role of settings?.roles ?? []) {
    const group = isBuiltinCollaborationRole(role.name) ? builtinRoles : customRoles;
    group.push(role);
  }
  const roleGroups = [
    { titleKey: 'feature.collaboration.settings.customRoles', roles: customRoles },
    { titleKey: 'feature.collaboration.settings.builtinRoles', roles: builtinRoles },
  ] as const;
  const selectedRole = settings?.roles.find((role) => role.name === path[0]);
  const editingRole = newRole ?? selectedRole;
  const creating = newRole !== null;
  const closeEditor = () => {
    setNewRole(null);
    if (path.length) navigate([]);
  };
  const saveRole = async (role: CollaborationAgentRole) => {
    if (!settings || !editingRole) return;
    // Reuse the new role ID if a failed response arrives after the save was committed.
    const roles = settings.roles.some((current) => current.name === role.name)
      ? settings.roles.map((current) => current.name === role.name ? role : current)
      : [...settings.roles, role];
    if (await save({ roles })) closeEditor();
  };
  const removeRole = async () => {
    if (!settings || !selectedRole || selectedRole.name === 'default') return;
    if (await save({ roles: settings.roles.filter((role) => role.name !== selectedRole.name) })) closeEditor();
  };

  return (
    <ui.PageLayout title={t('feature.collaboration.settings.role')} action={(
      <ui.Button variant="primary" icon={<Plus size={16} />} disabled={!settings || saving}
        onClick={() => setNewRole({ ...NEW_ROLE_DEFAULTS, name: `agent-${crypto.randomUUID()}` })}>
        {t('feature.collaboration.settings.add')}
      </ui.Button>
    )}>
      <ui.Section featureId="collaboration">
        {settings ? (
          <div className="collaboration-settings__role-groups">
            {roleGroups.filter(({ roles }) => roles.length > 0).map(({ titleKey, roles }) => (
              <section key={titleKey} className="collaboration-settings__role-group">
                <h2>{t(titleKey)}</h2>
                <div className="collaboration-settings__roles">
                  {roles.map(({ name, displayName, avatar }) => {
                    const label = translateCollaborationRoleName(name, displayName, t);
                    return (
                      <ui.Button key={name} type="button" variant="ghost" disabled={saving} title={label}
                        className="collaboration-settings__role-card" onClick={() => navigate([name])}>
                        <span className="collaboration-settings__role-avatar">
                          <AgentAvatar identity={{ displayName: label, avatarSeed: name, avatar }} size={28} />
                        </span>
                        <span className="collaboration-settings__role-name">{label}</span>
                        <ChevronRight className="collaboration-settings__role-chevron" size={16} aria-hidden="true" />
                      </ui.Button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : null}
        {editingRole && settings ? (
          <CollaborationRoleDialog key={creating ? 'create' : `role:${editingRole.name}`} ui={ui} translate={t}
            role={editingRole} creating={creating} models={models}
            saving={saving} onSave={saveRole} onRemove={!creating && editingRole.name !== 'default' ? removeRole : undefined}
            onClose={closeEditor} />
        ) : null}
        {error ? <ui.Toast key={error.id} tone="error" message={error.message} /> : null}
      </ui.Section>
    </ui.PageLayout>
  );
}
