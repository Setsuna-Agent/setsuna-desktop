import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export function SettingsDisclosure({ children, description, icon, title }: Readonly<{
  children: ReactNode;
  description?: string;
  icon: ReactNode;
  title: string;
}>) {
  return (
    <details className="sd-settings-disclosure">
      <summary className="sd-settings-disclosure__summary">
        <span className="sd-settings-disclosure__icon" aria-hidden="true">{icon}</span>
        <span className="sd-settings-disclosure__copy">
          <strong>{title}</strong>
          {description ? <small>{description}</small> : null}
        </span>
        <span className="sd-settings-disclosure__toggle" aria-hidden="true">
          <ChevronRight className="sd-settings-disclosure__chevron" size={15} />
        </span>
      </summary>
      <div className="sd-settings-disclosure__body">{children}</div>
    </details>
  );
}
