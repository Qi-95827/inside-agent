package dev.workbench.delivery.reader;

import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.Optional;

/** 教学首屏按块读取有界预览；实现必须只读已留存证据，不触碰工作区或模型。 */
public interface TeachingPreviewProvider {
  Optional<String> preview(RecordView record, BlockView block);

  static TeachingPreviewProvider none() {
    return (record, block) -> Optional.empty();
  }
}
