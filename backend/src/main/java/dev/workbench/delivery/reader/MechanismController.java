package dev.workbench.delivery.reader;

import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** InsideAgent 2.0 静态机制目录入口（零副作用、无需运行即可查询原理说明）。 */
@RestController
@RequestMapping("/api/mechanisms")
public class MechanismController {

  @GetMapping
  public ResponseEntity<List<MechanismCatalog.MechanismDefinition>> catalog(
      @RequestParam(required = false) String locale) {
    return ResponseEntity.ok()
        .cacheControl(CacheControl.noStore())
        .body(MechanismCatalog.definitions(locale));
  }
}
