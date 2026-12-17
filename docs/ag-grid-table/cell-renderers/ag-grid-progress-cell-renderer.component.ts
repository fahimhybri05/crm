import { Component } from '@angular/core';
import { ICellRendererAngularComp } from 'ag-grid-angular';
import { ICellRendererParams } from 'ag-grid-community';
import { Ui5MainModule } from '@ui5/webcomponents-ngx';
import { GridProgressCellValue } from '@shared/components/ag-grid-table/types/ag-grid-table.types';

/** Progress bar cell: the column's value is a GridProgressCellValue; a null value shows the column's `emptyText` param. */
@Component({
  selector: 'app-ag-grid-progress-cell-renderer',
  standalone: true,
  imports: [Ui5MainModule],
  template: `
    <div class="flex items-center h-full w-full">
      @if (value; as progress) {
        <ui5-progress-indicator
          class="w-full"
          [value]="progress.percent"
          [displayValue]="progress.displayValue"
          [valueState]="progress.valueState"
        ></ui5-progress-indicator>
      } @else {
        <span style="color: var(--sapContent_LabelColor, #556b82)">{{ emptyText }}</span>
      }
    </div>
  `,
})
export class AgGridProgressCellRendererComponent implements ICellRendererAngularComp {
  value: GridProgressCellValue | null = null;
  emptyText = '';

  agInit(
    params: ICellRendererParams<unknown, GridProgressCellValue | null> & { emptyText?: string },
  ): void {
    this.apply(params);
  }

  refresh(
    params: ICellRendererParams<unknown, GridProgressCellValue | null> & { emptyText?: string },
  ): boolean {
    this.apply(params);
    return true;
  }

  private apply(
    params: ICellRendererParams<unknown, GridProgressCellValue | null> & { emptyText?: string },
  ): void {
    this.value = params.value ?? null;
    this.emptyText = params.emptyText ?? '';
  }
}
