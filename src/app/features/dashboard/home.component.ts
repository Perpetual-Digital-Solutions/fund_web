import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { TranslatePipe } from '../../core/i18n.service';
import { EmptyStateComponent } from '../../shared/components/ui.components';
import { DashboardComponent } from './dashboard.component';
import { Office, OfficeDashboardComponent } from './office-dashboard.component';

/**
 * The first page after sign-in. A head office user sees the fund / portfolio dashboard with the unit business of the
 * whole organisation under it; a branch user the dashboard of his branch; an agent user the dashboard of his agent.
 */
@Component({
  selector: 'fs-home',
  standalone: true,
  imports: [TranslatePipe, DashboardComponent, OfficeDashboardComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (office(); as o) {
      @if (o.officeType === 'HO') {
        @if (canPortfolio) { <fs-dashboard /> }
        @if (canUnit) { <fs-office-dashboard [embedded]="canPortfolio" /> }
        @if (!canPortfolio && !canUnit) {
          <fs-empty icon="waving_hand" title="Welcome" text="Use the menu on the left to start" />
        }
      } @else {
        <fs-office-dashboard />
      }
    } @else {
      <div class="fs-row"><span class="fs-spinner"></span> {{ 'Loading...' | t }}</div>
    }
  `
})
export class HomeComponent implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  readonly canPortfolio = this.auth.hasPerm('DASHBOARD.VIEW');
  readonly canUnit = this.auth.hasPerm('UNIT.VIEW');
  readonly office = signal<Office | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      this.office.set(await this.api.exec<Office>('DASH.MY_OFFICE', {}, { silent: true }));
    } catch {
      this.office.set({ officeType: 'HO' });
    }
  }
}
