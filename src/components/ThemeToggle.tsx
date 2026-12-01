import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '../lib/theme';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/** Segmented System / Light / Dark switch. "System" follows the device setting. */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme();

  return (
    <div>
      <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Appearance</div>
      <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-gray-100" role="radiogroup" aria-label="Appearance">
        {OPTIONS.map(({ value, label, icon: Icon }) => {
          const active = preference === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setPreference(value)}
              className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-sm rounded-md hover:!shadow-none hover:!translate-y-0 ${
                active ? 'bg-surface text-gray-900 shadow-sm font-medium' : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
