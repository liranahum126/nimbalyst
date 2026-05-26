import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  MaterialSymbol,
  globalRegistry,
  serializeTrackerYAML,
  type TrackerDataModel,
  type FieldDefinition,
  type FieldType,
} from '@nimbalyst/runtime';
import {
  loadLayout,
  saveLayout,
  loadLegacyState,
  buildLayoutFromLegacy,
  reconcileLayout,
  addFolder,
  assignTypeToFolder,
  type TrackerSidebarLayout,
} from '../../../services/TrackerSidebarLayout';
import { writeTrackerYAML } from '../../../services/TrackerTypeFiles';

// ============================================================================
// Types
// ============================================================================

interface TrackerTypeCreatorProps {
  workspacePath: string;
  onClose: () => void;
  onCreated: () => void;
  /** When provided, the modal opens in edit mode and populates from this model. */
  editingModel?: TrackerDataModel;
}

interface FieldRow {
  id: string;
  name: string;
  type: FieldType;
  required: boolean;
  options: string;
  isLocked: boolean;
}

interface FormErrors {
  displayName?: string;
  typeId?: string;
  idPrefix?: string;
  fields?: string;
  submit?: string;
}

// ============================================================================
// Constants
// ============================================================================

const ICON_OPTIONS = [
  'task_alt',
  'bug_report',
  'lightbulb',
  'code',
  'package',
  'description',
  'people',
  'groups',
  'campaign',
  'science',
  'flag',
  'build',
  'star',
  'bookmark',
  'label',
  'folder',
  'inbox',
  'event',
  'checklist',
  'inventory_2',
  'engineering',
  'psychology',
  'track_changes',
  'article',
  'menu_book',
];

const COLOR_PRESETS = [
  '#3b82f6',
  '#ef4444',
  '#22c55e',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#f97316',
  '#6b7280',
  '#14b8a6',
];

const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: 'string', label: 'Text (short)' },
  { value: 'text', label: 'Text (long)' },
  { value: 'select', label: 'Select' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'multiselect', label: 'Multi-select' },
  { value: 'datetime', label: 'Date & Time' },
  { value: 'user', label: 'User' },
  { value: 'reference', label: 'Reference' },
];

const TYPE_ID_REGEX = /^[a-z][a-z0-9-_]*$/;
const ID_PREFIX_REGEX = /^[a-z][a-z0-9]{2,3}$/;

// ============================================================================
// Helpers
// ============================================================================

function toKebabCase(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s-_]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-/, '');
}

function deriveIdPrefix(displayName: string): string {
  const letters = displayName
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return letters.slice(0, 4);
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10);
}

interface FieldPreset {
  id: string;
  label: string;
  icon: string;
  field: Omit<FieldRow, 'id'>;
}

const FIELD_PRESETS: FieldPreset[] = [
  {
    id: 'priority',
    label: 'Priority',
    icon: 'priority_high',
    field: { name: 'priority', type: 'select', required: false, options: 'Critical, High, Medium, Low', isLocked: false },
  },
  {
    id: 'assignee',
    label: 'Assignee',
    icon: 'person',
    field: { name: 'assignee', type: 'user', required: false, options: '', isLocked: false },
  },
  {
    id: 'description',
    label: 'Description',
    icon: 'description',
    field: { name: 'description', type: 'text', required: false, options: '', isLocked: false },
  },
  {
    id: 'due_date',
    label: 'Due Date',
    icon: 'event',
    field: { name: 'dueDate', type: 'date', required: false, options: '', isLocked: false },
  },
  {
    id: 'progress',
    label: 'Progress',
    icon: 'percent',
    field: { name: 'progress', type: 'number', required: false, options: '', isLocked: false },
  },
  {
    id: 'tags',
    label: 'Tags',
    icon: 'label',
    field: { name: 'tags', type: 'array', required: false, options: '', isLocked: false },
  },
];

const DEFAULT_FIELDS_LS_KEY = 'nim.trackerCreator.defaultPresets';

function loadDefaultPresets(): string[] {
  try {
    const raw = window.localStorage.getItem(DEFAULT_FIELDS_LS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveDefaultPresets(presets: string[]): void {
  try {
    window.localStorage.setItem(DEFAULT_FIELDS_LS_KEY, JSON.stringify(presets));
  } catch {}
}

function buildDefaultFields(): FieldRow[] {
  const base: FieldRow[] = [
    {
      id: generateId(),
      name: 'title',
      type: 'string',
      required: true,
      options: '',
      isLocked: true,
    },
    {
      id: generateId(),
      name: 'status',
      type: 'select',
      required: false,
      options: 'Todo, In Progress, Done',
      isLocked: false,
    },
  ];

  const defaults = loadDefaultPresets();
  for (const presetId of defaults) {
    const preset = FIELD_PRESETS.find((p) => p.id === presetId);
    if (preset) {
      base.push({ id: generateId(), ...preset.field });
    }
  }

  return base;
}

function parseOptions(raw: string): Array<{ value: string; label: string }> {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((label) => {
      let value = label.toLowerCase().replace(/\s+/g, '-');
      // Normalize common aliases so they match BUILTIN_STATUS_COLORS keys
      if (value === 'todo') value = 'to-do';
      if (value === 'inprogress') value = 'in-progress';
      if (value === 'inreview') value = 'in-review';
      return { value, label };
    });
}

function buildFieldDefinition(row: FieldRow): FieldDefinition {
  const def: FieldDefinition = {
    name: row.name.trim(),
    type: row.type,
    required: row.required,
  };
  if ((row.type === 'select' || row.type === 'multiselect') && row.options.trim()) {
    def.options = parseOptions(row.options);
  }
  return def;
}

/** Convert a FieldDefinition from the model back into a FieldRow for the editor. */
function fieldDefToRow(def: FieldDefinition, locked: boolean): FieldRow {
  const optionsStr = def.options
    ? def.options.map((o) => o.label).join(', ')
    : '';
  return {
    id: generateId(),
    name: def.name,
    type: def.type,
    required: def.required ?? false,
    options: optionsStr,
    isLocked: locked,
  };
}

// ============================================================================
// Sub-components
// ============================================================================

function FormLabel({ children }: { children: React.ReactNode }) {
  return (
    <label className="block text-[12px] font-semibold text-[var(--nim-text-muted)] uppercase tracking-wide mb-1.5">
      {children}
    </label>
  );
}

function FormInput({
  value,
  onChange,
  placeholder,
  maxLength,
  className = '',
  mono = false,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  className?: string;
  mono?: boolean;
  disabled?: boolean;
}) {
  return (
    <input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
      className={`w-full px-2.5 py-1.5 text-[13px] bg-[var(--nim-bg)] border border-[var(--nim-border)] rounded-md text-[var(--nim-text)] outline-none focus:border-[var(--nim-primary)] transition-colors placeholder:text-[var(--nim-text-faint)] ${mono ? 'font-mono' : ''} ${disabled ? 'opacity-60 cursor-not-allowed' : ''} ${className}`}
    />
  );
}

function InlineError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-[11px] text-[#ef4444] mt-1">{message}</p>;
}

function FieldRowEditor({
  row,
  onUpdate,
  onRemove,
  allDisabled,
}: {
  row: FieldRow;
  onUpdate: (updated: FieldRow) => void;
  onRemove: () => void;
  allDisabled?: boolean;
}) {
  const showOptions = row.type === 'select' || row.type === 'multiselect';
  const isEffectivelyLocked = row.isLocked || allDisabled;

  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5 bg-[var(--nim-bg)] rounded-md border border-[var(--nim-border)]">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={row.name}
          onChange={(e) => onUpdate({ ...row, name: e.target.value })}
          placeholder="field_name"
          disabled={isEffectivelyLocked}
          className={`flex-1 px-2 py-1 text-[12px] font-mono bg-[var(--nim-bg-secondary)] border border-[var(--nim-border)] rounded text-[var(--nim-text)] outline-none focus:border-[var(--nim-primary)] transition-colors placeholder:text-[var(--nim-text-faint)] ${isEffectivelyLocked ? 'opacity-60 cursor-not-allowed' : ''}`}
        />
        <select
          value={row.type}
          onChange={(e) => onUpdate({ ...row, type: e.target.value as FieldType })}
          disabled={allDisabled}
          className={`px-2 py-1 text-[12px] bg-[var(--nim-bg-secondary)] border border-[var(--nim-border)] rounded text-[var(--nim-text)] outline-none focus:border-[var(--nim-primary)] cursor-pointer ${allDisabled ? 'opacity-60 cursor-not-allowed' : ''}`}
        >
          {FIELD_TYPES.map((ft) => (
            <option key={ft.value} value={ft.value}>
              {ft.label}
            </option>
          ))}
        </select>
        <label className={`flex items-center gap-1 text-[11px] text-[var(--nim-text-muted)] select-none whitespace-nowrap ${allDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            checked={row.required}
            onChange={(e) => onUpdate({ ...row, required: e.target.checked })}
            disabled={allDisabled}
            className={allDisabled ? 'cursor-not-allowed' : 'cursor-pointer'}
          />
          Required
        </label>
        {isEffectivelyLocked ? (
          <div className="w-5 h-5 shrink-0 flex items-center justify-center">
            <MaterialSymbol icon="lock" size={12} className="text-[var(--nim-text-faint)]" />
          </div>
        ) : (
          <button
            onClick={onRemove}
            className="w-5 h-5 shrink-0 flex items-center justify-center rounded text-[var(--nim-text-faint)] hover:text-[#ef4444] hover:bg-[var(--nim-bg-tertiary)] cursor-pointer transition-colors"
            title="Remove field"
          >
            <MaterialSymbol icon="close" size={12} />
          </button>
        )}
      </div>
      {showOptions && (
        <div className="pl-1">
          <input
            type="text"
            value={row.options}
            onChange={(e) => onUpdate({ ...row, options: e.target.value })}
            placeholder="Option 1, Option 2, Option 3"
            disabled={allDisabled}
            className={`w-full px-2 py-1 text-[11px] bg-[var(--nim-bg-secondary)] border border-[var(--nim-border)] rounded text-[var(--nim-text)] outline-none focus:border-[var(--nim-primary)] transition-colors placeholder:text-[var(--nim-text-faint)] ${allDisabled ? 'opacity-60 cursor-not-allowed' : ''}`}
          />
          <p className="text-[10px] text-[var(--nim-text-faint)] mt-1">Comma-separated option labels</p>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// TrackerTypeCreator
// ============================================================================

export function TrackerTypeCreator({
  workspacePath,
  onClose,
  onCreated,
  editingModel,
}: TrackerTypeCreatorProps) {
  const isEditMode = editingModel !== undefined;
  const isBuiltinEdit = isEditMode && globalRegistry.isBuiltin(editingModel!.type);

  // Initialize form state — in edit mode, populate from editingModel
  const [displayName, setDisplayName] = useState(editingModel?.displayName ?? '');
  const [displayNamePlural, setDisplayNamePlural] = useState(editingModel?.displayNamePlural ?? '');
  const [typeId, setTypeId] = useState(editingModel?.type ?? '');
  const [typeIdManuallyEdited, setTypeIdManuallyEdited] = useState(false);
  const [idPrefix, setIdPrefix] = useState(editingModel?.idPrefix ?? '');
  const [idPrefixManuallyEdited, setIdPrefixManuallyEdited] = useState(false);
  const [icon, setIcon] = useState(editingModel?.icon ?? 'task_alt');
  const [color, setColor] = useState(editingModel?.color ?? '#3b82f6');
  const [colorInput, setColorInput] = useState(editingModel?.color ?? '#3b82f6');
  const [inlineMode, setInlineMode] = useState(editingModel?.modes?.inline ?? true);
  const [fullDocMode, setFullDocMode] = useState(editingModel?.modes?.fullDocument ?? false);

  // Build initial field rows from editingModel or defaults
  const [fields, setFields] = useState<FieldRow[]>(() => {
    if (editingModel?.fields && editingModel.fields.length > 0) {
      return editingModel.fields.map((def) =>
        fieldDefToRow(def, def.name === 'title')
      );
    }
    return buildDefaultFields();
  });

  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Folder state (only used in create mode)
  const [sidebarLayout, setSidebarLayout] = useState<TrackerSidebarLayout>({ entries: [] });
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isEditMode) return; // No folder dropdown needed in edit mode
    (async () => {
      let saved = await loadLayout(workspacePath);
      if (saved.entries.length === 0) {
        const legacy = await loadLegacyState(workspacePath);
        const models = globalRegistry.getAll();
        saved = buildLayoutFromLegacy(models, legacy.folders, legacy.overrides);
      }
      setSidebarLayout(saved);
    })();
  }, [workspacePath, isEditMode]);

  // Sync color input with color state when swatch is clicked
  useEffect(() => {
    setColorInput(color);
  }, [color]);

  // Auto-derive typeId from displayName when not manually edited (create mode only)
  useEffect(() => {
    if (isEditMode) return;
    if (!typeIdManuallyEdited) {
      setTypeId(toKebabCase(displayName));
    }
  }, [displayName, typeIdManuallyEdited, isEditMode]);

  // Auto-derive idPrefix from displayName when not manually edited (create mode only)
  useEffect(() => {
    if (isEditMode) return;
    if (!idPrefixManuallyEdited) {
      setIdPrefix(deriveIdPrefix(displayName));
    }
  }, [displayName, idPrefixManuallyEdited, isEditMode]);

  const handleOverlayClick = useCallback((e: React.MouseEvent) => {
    if (e.target === overlayRef.current) {
      onClose();
    }
  }, [onClose]);

  const handleDisplayNameChange = useCallback((val: string) => {
    setDisplayName(val);
    if (!isEditMode) {
      if (!typeIdManuallyEdited) {
        setTypeId(toKebabCase(val));
      }
      if (!idPrefixManuallyEdited) {
        setIdPrefix(deriveIdPrefix(val));
      }
    }
    setErrors((prev) => ({ ...prev, displayName: undefined }));
  }, [typeIdManuallyEdited, idPrefixManuallyEdited, isEditMode]);

  const handleTypeIdChange = useCallback((val: string) => {
    const normalized = val.toLowerCase();
    setTypeId(normalized);
    setTypeIdManuallyEdited(true);
    setErrors((prev) => ({ ...prev, typeId: undefined }));
  }, []);

  const handleIdPrefixChange = useCallback((val: string) => {
    const normalized = val.toLowerCase().replace(/[^a-z0-9]/g, '');
    setIdPrefix(normalized);
    setIdPrefixManuallyEdited(true);
    setErrors((prev) => ({ ...prev, idPrefix: undefined }));
  }, []);

  const handleColorInputChange = useCallback((val: string) => {
    setColorInput(val);
    if (/^#[0-9a-fA-F]{6}$/.test(val)) {
      setColor(val);
    }
  }, []);

  const handleColorInputBlur = useCallback(() => {
    if (/^#[0-9a-fA-F]{6}$/.test(colorInput)) {
      setColor(colorInput);
    } else {
      setColorInput(color);
    }
  }, [colorInput, color]);

  const addField = useCallback(() => {
    setFields((prev) => [
      ...prev,
      {
        id: generateId(),
        name: '',
        type: 'string',
        required: false,
        options: '',
        isLocked: false,
      },
    ]);
    setErrors((prev) => ({ ...prev, fields: undefined }));
  }, []);

  const updateField = useCallback((id: string, updated: FieldRow) => {
    setFields((prev) => prev.map((f) => (f.id === id ? updated : f)));
  }, []);

  const removeField = useCallback((id: string) => {
    setFields((prev) => {
      const removed = prev.find((f) => f.id === id);
      if (removed) {
        const matchingPreset = FIELD_PRESETS.find((p) => p.field.name === removed.name);
        if (matchingPreset) {
          const current = loadDefaultPresets();
          if (current.includes(matchingPreset.id)) {
            saveDefaultPresets(current.filter((pid) => pid !== matchingPreset.id));
          }
        }
      }
      return prev.filter((f) => f.id !== id);
    });
  }, []);

  const validateCreate = useCallback((): FormErrors => {
    const errs: FormErrors = {};

    if (!displayName.trim()) {
      errs.displayName = 'Display name is required.';
    }

    if (!typeId) {
      errs.typeId = 'Type ID is required.';
    } else if (!TYPE_ID_REGEX.test(typeId)) {
      errs.typeId = 'Must start with a letter and contain only lowercase letters, digits, hyphens, or underscores.';
    } else {
      const existing = globalRegistry.getAll().map((m) => m.type);
      if (existing.includes(typeId)) {
        errs.typeId = `A tracker type with ID "${typeId}" already exists.`;
      }
    }

    if (!idPrefix) {
      errs.idPrefix = 'ID prefix is required.';
    } else if (!ID_PREFIX_REGEX.test(idPrefix)) {
      errs.idPrefix = 'Must be 3-4 lowercase alphanumeric characters with no leading digit.';
    }

    const validFields = fields.filter((f) => f.name.trim());
    if (validFields.length === 0) {
      errs.fields = 'At least one field with a name is required.';
    }

    return errs;
  }, [displayName, typeId, idPrefix, fields]);

  const validateEdit = useCallback((): FormErrors => {
    const errs: FormErrors = {};
    if (!displayName.trim()) {
      errs.displayName = 'Display name is required.';
    }
    if (!isBuiltinEdit) {
      const validFields = fields.filter((f) => f.name.trim());
      if (validFields.length === 0) {
        errs.fields = 'At least one field with a name is required.';
      }
    }
    return errs;
  }, [displayName, fields, isBuiltinEdit]);

  const handleCreate = useCallback(async () => {
    const errs = validateCreate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setIsSubmitting(true);
    setErrors({});

    try {
      const resolvedGroup: string | undefined = isCreatingFolder && newFolderName.trim()
        ? newFolderName.trim()
        : selectedFolder || undefined;

      const fieldDefs: FieldDefinition[] = fields
        .filter((f) => f.name.trim())
        .map(buildFieldDefinition);

      const fieldNames = new Set(fieldDefs.map((f) => f.name));
      const autoRoles: Partial<Record<string, string>> = {};
      if (fieldNames.has('status')) autoRoles.workflowStatus = 'status';
      if (fieldNames.has('priority')) autoRoles.priority = 'priority';
      if (fieldNames.has('assignee')) autoRoles.assignee = 'assignee';
      if (fieldNames.has('owner')) autoRoles.assignee = 'owner';
      if (fieldNames.has('dueDate')) autoRoles.dueDate = 'dueDate';
      if (fieldNames.has('progress')) autoRoles.progress = 'progress';
      if (fieldNames.has('tags')) autoRoles.tags = 'tags';

      const model: TrackerDataModel = {
        type: typeId,
        displayName: displayName.trim(),
        displayNamePlural: (displayNamePlural.trim() || `${displayName.trim()}s`),
        icon,
        color,
        modes: {
          inline: inlineMode,
          fullDocument: fullDocMode,
        },
        idPrefix,
        idFormat: 'ulid',
        fields: fieldDefs,
        ...(Object.keys(autoRoles).length > 0 ? { roles: autoRoles } : {}),
        ...(resolvedGroup ? { group: resolvedGroup } : {}),
      };

      const yamlContent = serializeTrackerYAML(model);
      const filePath = `${workspacePath}/.nimbalyst/trackers/${model.type}.yaml`;

      const result = await (window as any).electronAPI.createFile(filePath, yamlContent);
      if (result && result.success === false) {
        setErrors({ submit: result.error ?? 'Failed to create tracker file.' });
        setIsSubmitting(false);
        return;
      }

      globalRegistry.register(model);

      // Update layout: ensure folder exists (if new), then move type into it
      if (resolvedGroup) {
        let currentLayout = await loadLayout(workspacePath);
        if (currentLayout.entries.length === 0) {
          const legacy = await loadLegacyState(workspacePath);
          currentLayout = buildLayoutFromLegacy(
            globalRegistry.getAll(),
            legacy.folders,
            legacy.overrides
          );
        }
        const withFolder = isCreatingFolder
          ? addFolder(currentLayout, resolvedGroup)
          : currentLayout;
        const reconciled = reconcileLayout(withFolder, globalRegistry.getAll());
        const withAssignment = assignTypeToFolder(reconciled, typeId, resolvedGroup);
        await saveLayout(workspacePath, withAssignment);
      }

      onCreated();
      onClose();
    } catch (err) {
      setErrors({ submit: err instanceof Error ? err.message : 'An unexpected error occurred.' });
      setIsSubmitting(false);
    }
  }, [
    validateCreate,
    fields,
    typeId,
    displayName,
    displayNamePlural,
    icon,
    color,
    inlineMode,
    fullDocMode,
    idPrefix,
    workspacePath,
    onCreated,
    onClose,
    selectedFolder,
    isCreatingFolder,
    newFolderName,
  ]);

  const handleSave = useCallback(async () => {
    if (!editingModel) return;

    const errs = validateEdit();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }

    setIsSubmitting(true);
    setErrors({});

    try {
      const fieldDefs: FieldDefinition[] = isBuiltinEdit
        ? editingModel.fields // don't change fields for builtins
        : fields.filter((f) => f.name.trim()).map(buildFieldDefinition);

      const updated: TrackerDataModel = {
        ...editingModel,
        displayName: displayName.trim(),
        displayNamePlural: displayNamePlural.trim() || `${displayName.trim()}s`,
        icon,
        color,
        modes: {
          inline: inlineMode,
          fullDocument: fullDocMode,
        },
        fields: fieldDefs,
      };

      const result = await writeTrackerYAML(workspacePath, updated);
      if (!result.success) {
        setErrors({ submit: result.error ?? 'Failed to save tracker file.' });
        setIsSubmitting(false);
        return;
      }

      globalRegistry.register(updated);
      onCreated();
      onClose();
    } catch (err) {
      setErrors({ submit: err instanceof Error ? err.message : 'An unexpected error occurred.' });
      setIsSubmitting(false);
    }
  }, [
    editingModel,
    validateEdit,
    fields,
    displayName,
    displayNamePlural,
    icon,
    color,
    inlineMode,
    fullDocMode,
    workspacePath,
    onCreated,
    onClose,
    isBuiltinEdit,
  ]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    }
  }, [onClose]);

  const modalTitle = isEditMode ? 'Edit Tracker Type' : 'Create Custom Tracker Type';
  const modalSubtitle = isEditMode
    ? isBuiltinEdit
      ? 'Cosmetic edits only — fields and IDs are locked for built-in types.'
      : 'Edit display settings and fields for this tracker type.'
    : 'Define a new tracker type for your workspace.';
  const submitLabel = isEditMode
    ? isSubmitting ? 'Saving…' : 'Save Changes'
    : isSubmitting ? 'Creating…' : 'Create Tracker';

  return (
    <div
      ref={overlayRef}
      onClick={handleOverlayClick}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      tabIndex={-1}
    >
      <div
        className="relative flex flex-col bg-[var(--nim-bg)] border border-[var(--nim-border)] rounded-xl shadow-2xl w-full max-w-[560px] max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--nim-border)] shrink-0">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--nim-text)]">{modalTitle}</h2>
            <p className="text-[12px] text-[var(--nim-text-muted)] mt-0.5">{modalSubtitle}</p>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-md text-[var(--nim-text-muted)] hover:text-[var(--nim-text)] hover:bg-[var(--nim-bg-secondary)] cursor-pointer transition-colors"
          >
            <MaterialSymbol icon="close" size={16} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">

          {/* Display Name + Type ID */}
          <div>
            <FormLabel>Display Name</FormLabel>
            <FormInput
              value={displayName}
              onChange={handleDisplayNameChange}
              placeholder="e.g. Bug Report"
            />
            <InlineError message={errors.displayName} />
            {typeId && (
              <p className="text-[11px] text-[var(--nim-text-faint)] mt-1">
                Type ID: <span className="font-mono">{typeId}</span>
              </p>
            )}
          </div>

          {/* Display Name Plural */}
          <div>
            <FormLabel>Display Name (Plural)</FormLabel>
            <FormInput
              value={displayNamePlural}
              onChange={setDisplayNamePlural}
              placeholder={displayName ? `e.g. ${displayName}s` : 'e.g. Bug Reports'}
            />
          </div>

          {/* Type ID */}
          <div>
            <FormLabel>
              Type ID
              {isEditMode && (
                <span className="inline-flex items-center gap-1 ml-2 normal-case">
                  <MaterialSymbol icon="lock" size={11} className="text-[var(--nim-text-faint)]" />
                  <span className="text-[10px] font-normal text-[var(--nim-text-faint)]">
                    Cannot be changed after creation
                  </span>
                </span>
              )}
            </FormLabel>
            <FormInput
              value={typeId}
              onChange={handleTypeIdChange}
              placeholder="e.g. bug-report"
              mono
              disabled={isEditMode}
            />
            <InlineError message={errors.typeId} />
            {!isEditMode && (
              <p className="text-[10px] text-[var(--nim-text-faint)] mt-1">
                Lowercase letters, digits, hyphens, underscores. Cannot be changed later.
              </p>
            )}
          </div>

          {/* ID Prefix */}
          <div>
            <FormLabel>
              ID Prefix
              {isEditMode && (
                <span className="inline-flex items-center gap-1 ml-2 normal-case">
                  <MaterialSymbol icon="lock" size={11} className="text-[var(--nim-text-faint)]" />
                  <span className="text-[10px] font-normal text-[var(--nim-text-faint)]">
                    Cannot be changed after creation
                  </span>
                </span>
              )}
            </FormLabel>
            <div className="flex items-center gap-2">
              <div className="w-28">
                <FormInput
                  value={idPrefix}
                  onChange={handleIdPrefixChange}
                  placeholder="e.g. bugr"
                  maxLength={4}
                  mono
                  disabled={isEditMode}
                />
              </div>
              <span className="text-[13px] text-[var(--nim-text-faint)] font-mono">-01J...</span>
            </div>
            <InlineError message={errors.idPrefix} />
            {!isEditMode && (
              <p className="text-[10px] text-[var(--nim-text-faint)] mt-1">
                3-4 lowercase alphanumeric characters, no leading digit.
              </p>
            )}
          </div>

          {/* Icon */}
          <div>
            <FormLabel>Icon</FormLabel>
            <div className="flex items-center gap-2 mb-2">
              <div
                className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
                style={{ background: `${color}20` }}
              >
                <MaterialSymbol icon={icon} size={18} style={{ color }} fill />
              </div>
              <FormInput
                value={icon}
                onChange={setIcon}
                placeholder="Material Symbol name"
              />
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(32px,1fr))] gap-1">
              {ICON_OPTIONS.map((ic) => (
                <button
                  key={ic}
                  onClick={() => setIcon(ic)}
                  title={ic}
                  className={`w-8 h-8 flex items-center justify-center rounded-md cursor-pointer transition-colors ${
                    icon === ic
                      ? 'bg-[var(--nim-primary)] text-white'
                      : 'bg-[var(--nim-bg-secondary)] text-[var(--nim-text-muted)] hover:bg-[var(--nim-bg-tertiary)] hover:text-[var(--nim-text)]'
                  }`}
                >
                  <MaterialSymbol icon={ic} size={16} />
                </button>
              ))}
            </div>
          </div>

          {/* Color */}
          <div>
            <FormLabel>Color</FormLabel>
            <div className="flex items-center gap-2 mb-2">
              <div
                className="w-7 h-7 rounded-md border border-[var(--nim-border)] shrink-0"
                style={{ background: color }}
              />
              <input
                type="text"
                value={colorInput}
                onChange={(e) => handleColorInputChange(e.target.value)}
                onBlur={handleColorInputBlur}
                placeholder="#3b82f6"
                maxLength={7}
                className="w-28 px-2.5 py-1.5 text-[13px] font-mono bg-[var(--nim-bg)] border border-[var(--nim-border)] rounded-md text-[var(--nim-text)] outline-none focus:border-[var(--nim-primary)] transition-colors placeholder:text-[var(--nim-text-faint)]"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  onClick={() => setColor(preset)}
                  title={preset}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform hover:scale-110 ${
                    color === preset ? 'ring-2 ring-offset-1 ring-[var(--nim-primary)] ring-offset-[var(--nim-bg)]' : ''
                  }`}
                  style={{ background: preset }}
                />
              ))}
            </div>
          </div>

          {/* Modes */}
          <div>
            <FormLabel>Modes</FormLabel>
            <div className="flex flex-col gap-2">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={inlineMode}
                  onChange={(e) => setInlineMode(e.target.checked)}
                  className="mt-0.5 cursor-pointer"
                />
                <div>
                  <div className="text-[13px] text-[var(--nim-text)]">Inline mode</div>
                  <div className="text-[11px] text-[var(--nim-text-faint)]">Use in markdown documents (e.g. <code className="text-[10px] bg-[var(--nim-bg-secondary)] px-1 rounded">#type[...]</code>)</div>
                </div>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={fullDocMode}
                  onChange={(e) => setFullDocMode(e.target.checked)}
                  className="mt-0.5 cursor-pointer"
                />
                <div>
                  <div className="text-[13px] text-[var(--nim-text)]">Full document mode</div>
                  <div className="text-[11px] text-[var(--nim-text-faint)]">Items get their own dedicated pages</div>
                </div>
              </label>
            </div>
          </div>

          {/* Folder (create mode only) */}
          {!isEditMode && (
            <div>
              <FormLabel>Folder</FormLabel>
              <select
                value={isCreatingFolder ? '__new__' : selectedFolder}
                onChange={(e) => {
                  if (e.target.value === '__new__') {
                    setIsCreatingFolder(true);
                    setSelectedFolder('');
                  } else {
                    setIsCreatingFolder(false);
                    setSelectedFolder(e.target.value);
                  }
                }}
                className="w-full px-2.5 py-1.5 text-[13px] bg-[var(--nim-bg)] border border-[var(--nim-border)] rounded-md text-[var(--nim-text)] outline-none focus:border-[var(--nim-primary)] cursor-pointer transition-colors"
              >
                <option value="">(no folder)</option>
                {sidebarLayout.entries
                  .filter((e): e is Extract<typeof e, { kind: 'folder' }> => e.kind === 'folder')
                  .map((f) => (
                    <option key={f.name} value={f.name}>{f.name}</option>
                  ))}
                <option value="__new__">Create new folder…</option>
              </select>
              {isCreatingFolder && (
                <div className="mt-2">
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="New folder name"
                    autoFocus
                    className="w-full px-2.5 py-1.5 text-[13px] bg-[var(--nim-bg)] border border-[var(--nim-primary)] rounded-md text-[var(--nim-text)] outline-none transition-colors placeholder:text-[var(--nim-text-faint)]"
                  />
                  <p className="text-[10px] text-[var(--nim-text-faint)] mt-1">
                    The folder will be created when you click "Create Tracker".
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Fields */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <FormLabel>Fields</FormLabel>
              {!isBuiltinEdit && (
                <button
                  onClick={addField}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-[var(--nim-text-muted)] hover:text-[var(--nim-text)] bg-[var(--nim-bg-secondary)] hover:bg-[var(--nim-bg-tertiary)] border border-[var(--nim-border)] rounded cursor-pointer transition-colors"
                >
                  <MaterialSymbol icon="add" size={12} />
                  Add field
                </button>
              )}
            </div>

            {/* Quick-add preset fields */}
            {!isBuiltinEdit && (
              <div className="mb-3">
                <div className="flex items-center gap-1 mb-1.5">
                  <span className="text-[10px] text-[var(--nim-text-faint)]">Quick add:</span>
                  <div className="flex flex-wrap gap-1">
                    {FIELD_PRESETS.map((preset) => {
                      const alreadyAdded = fields.some((f) => f.name === preset.field.name);
                      return (
                        <button
                          key={preset.id}
                          disabled={alreadyAdded}
                          onClick={() => {
                            if (alreadyAdded) return;
                            setFields((prev) => [...prev, { id: generateId(), ...preset.field }]);
                          }}
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded border transition-colors ${
                            alreadyAdded
                              ? 'border-transparent text-[var(--nim-text-disabled)] cursor-default line-through'
                              : 'border-[var(--nim-border)] text-[var(--nim-text-muted)] hover:text-[var(--nim-text)] hover:bg-[var(--nim-bg-tertiary)] cursor-pointer'
                          }`}
                          title={alreadyAdded ? `${preset.label} already added` : `Add ${preset.label} field`}
                        >
                          <MaterialSymbol icon={preset.icon} size={11} />
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Default presets config (only in create mode) */}
                {!isEditMode && (
                  <details className="text-[10px]">
                    <summary className="text-[var(--nim-text-faint)] cursor-pointer hover:text-[var(--nim-text-muted)]">
                      Default fields for new tracker types
                    </summary>
                    <div className="flex flex-wrap gap-1 mt-1 pl-3">
                      {FIELD_PRESETS.map((preset) => {
                        const isDefault = loadDefaultPresets().includes(preset.id);
                        return (
                          <label key={preset.id} className="inline-flex items-center gap-1 text-[var(--nim-text-muted)] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isDefault}
                              onChange={(e) => {
                                const current = loadDefaultPresets();
                                const next = e.target.checked
                                  ? [...current, preset.id]
                                  : current.filter((id) => id !== preset.id);
                                saveDefaultPresets(next);
                              }}
                              className="cursor-pointer"
                            />
                            {preset.label}
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[var(--nim-text-faint)] mt-1 pl-3">Checked fields will auto-add when creating any new tracker type.</p>
                  </details>
                )}
              </div>
            )}

            {/* Edit-mode warning banner (non-builtin only) */}
            {isEditMode && !isBuiltinEdit && (
              <div className="flex items-start gap-2 px-3 py-2.5 mb-3 bg-[rgba(245,158,11,0.08)] border border-[rgba(245,158,11,0.25)] rounded-md">
                <MaterialSymbol icon="info" size={13} className="text-[#f59e0b] shrink-0 mt-0.5" />
                <p className="text-[11px] text-[var(--nim-text-muted)] leading-relaxed">
                  Renaming a field doesn't migrate existing item data. Removed fields stay in the database but won't display.
                </p>
              </div>
            )}

            {/* Builtin fields locked notice */}
            {isBuiltinEdit && (
              <div className="flex items-start gap-2 px-3 py-2.5 mb-3 bg-[var(--nim-bg-secondary)] border border-[var(--nim-border)] rounded-md">
                <MaterialSymbol icon="lock" size={13} className="text-[var(--nim-text-faint)] shrink-0 mt-0.5" />
                <p className="text-[11px] text-[var(--nim-text-muted)] leading-relaxed">
                  Built-in type — fields cannot be edited.
                </p>
              </div>
            )}

            <div className="flex flex-col gap-2">
              {fields.map((row) => (
                <FieldRowEditor
                  key={row.id}
                  row={row}
                  onUpdate={(updated) => updateField(row.id, updated)}
                  onRemove={() => removeField(row.id)}
                  allDisabled={isBuiltinEdit}
                />
              ))}
            </div>
            <InlineError message={errors.fields} />
          </div>

        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-[var(--nim-border)] shrink-0 bg-[var(--nim-bg)]">
          <div className="flex-1">
            {errors.submit && (
              <p className="text-[11px] text-[#ef4444]">{errors.submit}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 text-[13px] font-medium text-[var(--nim-text-muted)] hover:text-[var(--nim-text)] bg-transparent hover:bg-[var(--nim-bg-secondary)] border border-[var(--nim-border)] rounded-md cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Cancel
            </button>
            <button
              onClick={isEditMode ? handleSave : handleCreate}
              disabled={isSubmitting}
              className="px-3.5 py-1.5 text-[13px] font-medium text-white bg-[var(--nim-primary)] hover:opacity-90 rounded-md cursor-pointer transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
