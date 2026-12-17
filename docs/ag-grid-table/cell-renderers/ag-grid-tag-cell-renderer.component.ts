import { Component } from '@angular/core';
import { ICellRendererAngularComp } from 'ag-grid-angular';
import { ICellRendererParams } from 'ag-grid-community';
import { Ui5MainModule } from '@ui5/webcomponents-ngx';
import { GridTagCellValue } from '@shared/components/ag-grid-table/types/ag-grid-table.types';

/** Theme-aware status tag cell: the column's value is a GridTagCellValue (null renders nothing). */
@Component({
  selector: 'app-ag-grid-tag-cell-renderer',
  standalone: true,
  imports: [Ui5MainModule],
  template: `
    <div class="flex items-center gap-2 h-full">
      @if (value; as tag) {
        @if (tag.spinning) {
          <span
            class="inline-block h-3.5 w-3.5 shrink-0 rounded-full border-2 animate-spin border-[color:var(--sapContent_ForegroundBorderColor,#d9d9d9)] border-t-[color:var(--sapInformativeColor,#0070f2)]"
            aria-hidden="true"
          ></span>
        }
        <ui5-tag
          [design]="tag.design"
          [colorScheme]="tag.colorScheme ?? '1'"
          wrapping-type="None"
          >{{ tag.text }}</ui5-tag
        >
      }
    </div>
  `,
})
export class AgGridTagCellRendererComponent implements ICellRendererAngularComp {
  value: GridTagCellValue | null = null;

  agInit(params: ICellRendererParams<unknown, GridTagCellValue | null>): void {
    this.value = params.value ?? null;
  }

  refresh(params: ICellRendererParams<unknown, GridTagCellValue | null>): boolean {
    this.value = params.value ?? null;
    return true;
  }
}
