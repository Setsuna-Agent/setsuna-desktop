import { Virtualizer } from '@pierre/diffs/react';
import { useMemo, type ComponentProps } from 'react';
import type { DesktopDiffFile, DesktopDiffSummary } from '../contracts/index.js';
import { ReviewSummarySection } from './ReviewDiffView.js';
import { ReviewFileNavigator } from './ReviewFileNavigator.js';

const SINGLE_FILE_EXPANSION_REQUEST = { expanded: true, version: 0 } as const;

type ReviewFileBrowserProps = ComponentProps<typeof ReviewSummarySection> & {
  files: DesktopDiffFile[];
  selectedFile: DesktopDiffFile | null;
  navigatorVisible: boolean;
  singleFileReview: boolean;
  onSelectFile(filePath: string): void;
};

/**
 * Large reviews keep exactly one diff renderer mounted. The adjacent navigator
 * owns filter, layout and width state so directory interactions cannot rerender the heavy diff.
 */
export function ReviewFileBrowser({
  fileExpansionRequest,
  files,
  navigatorVisible,
  selectedFile,
  singleFileReview,
  summary,
  onSelectFile,
  ...summarySectionProps
}: ReviewFileBrowserProps) {
  const selectedSummary = useMemo<DesktopDiffSummary | null>(() => {
    if (!singleFileReview || !selectedFile) return null;
    return { additions: selectedFile.additions, deletions: selectedFile.deletions, files: [selectedFile] };
  }, [selectedFile, singleFileReview]);

  return (
    <div className="desktop-review-file-browser">
      <Virtualizer
        className={`desktop-review-panel__sections desktop-review-file-browser__diff${files.length ? '' : ' desktop-review-panel__sections--empty'}`}
        contentClassName="desktop-review-panel__sections-content"
      >
        <ReviewSummarySection
          {...summarySectionProps}
          fileExpansionRequest={singleFileReview ? SINGLE_FILE_EXPANSION_REQUEST : fileExpansionRequest}
          summary={singleFileReview ? selectedSummary : summary}
        />
      </Virtualizer>
      {files.length > 0 && (
        <ReviewFileNavigator
          visible={navigatorVisible}
          files={files}
          selectedPath={selectedFile?.path ?? null}
          onSelect={onSelectFile}
        />
      )}
    </div>
  );
}
