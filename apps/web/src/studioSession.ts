import type { UnpackedProjectPackage } from './import/projectPackage.js';

export interface SharedStudioSession {
  pkg?: UnpackedProjectPackage;
  activeSceneIdx?: number;
  linkText?: string;
  resolvedUrl?: string | null;
  sourceUrl?: string;
  sourceName?: string;
  currentTimeMs?: number;
}
