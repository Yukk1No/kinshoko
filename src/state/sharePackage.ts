import { createBackendMirror } from "../ipc/backendMirror";
import { inspectSharePackage, shareExportPreview, suggestShareLibraryName } from "../ipc/sharePackage";

// 导入按包路径、导出按图库 ID 读取，两个方向的键互不相干。
export const shareImportPreviewMirror = createBackendMirror({ read: inspectSharePackage });
export const shareExportPreviewMirror = createBackendMirror({ read: shareExportPreview });

// 建议名只依赖包里读到的图库名；读不到时仍可手填。
export const shareLibraryNameMirror = createBackendMirror({ read: suggestShareLibraryName });
