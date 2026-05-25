import { parseTrackerYAML, serializeTrackerYAML } from '@nimbalyst/runtime';
import type { TrackerDataModel } from '@nimbalyst/runtime';

interface FolderEntry {
  type: string;
  name: string;
}

async function findTrackerYAMLPath(workspacePath: string, type: string): Promise<string | null> {
  const api = (window as any).electronAPI;
  const trackersDir = `${workspacePath}/.nimbalyst/trackers`;
  let files: FolderEntry[] = [];
  try {
    files = await api.getFolderContents(trackersDir);
  } catch {
    return null;
  }
  const yamlFiles = files.filter(
    (f) => f.type === 'file' && (f.name.endsWith('.yaml') || f.name.endsWith('.yml'))
  );
  for (const file of yamlFiles) {
    const filePath = `${trackersDir}/${file.name}`;
    try {
      const result = await api.readFileContent(filePath);
      if (!result?.success || !result.content) continue;
      const model = parseTrackerYAML(result.content);
      if (model.type === type) return filePath;
    } catch {
      // Skip unparseable files
    }
  }
  return null;
}

export async function deleteTrackerYAML(workspacePath: string, type: string): Promise<boolean> {
  const api = (window as any).electronAPI;
  const path = await findTrackerYAMLPath(workspacePath, type);
  if (!path) return false;
  await api.deleteFile(path);
  return true;
}

export async function writeTrackerYAML(
  workspacePath: string,
  model: TrackerDataModel
): Promise<{ success: boolean; error?: string }> {
  const api = (window as any).electronAPI;
  const yaml = serializeTrackerYAML(model);
  const existingPath = await findTrackerYAMLPath(workspacePath, model.type);
  const targetPath = existingPath ?? `${workspacePath}/.nimbalyst/trackers/${model.type}.yaml`;
  try {
    if (existingPath) {
      const result = await api.saveFile(yaml, targetPath);
      if (result && result.success === false) {
        return { success: false, error: result.error ?? 'Failed to save tracker file.' };
      }
    } else {
      const result = await api.createFile(targetPath, yaml);
      if (result && result.success === false) {
        return { success: false, error: result.error ?? 'Failed to create tracker file.' };
      }
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
  }
}
