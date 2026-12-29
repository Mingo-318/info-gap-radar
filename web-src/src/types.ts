export type Status = "未确认" | "深入" | "采用" | "保留" | "跳过";
export const STATUSES: Status[] = ["未确认", "深入", "采用", "保留", "跳过"];

export interface SupportingSource { label: string; url: string }

export type OutcomeStage = "验证中" | "已成交" | "暂停" | "已放弃";

export interface CardOutcome {
  stage: OutcomeStage | string;
  hours?: number;
  cost?: number;
  revenue?: number;
  currency?: string;
  note?: string;
  updated_at?: string;
}

export interface Card {
  id: string;
  title: string;
  score: number;
  tier: string;
  score_breakdown: Record<string, number>;
  score_reason: string;
  opportunity: string;
  info_gap: string;
  fit_for_user: string;
  first_step: string;
  risks_and_cost: string;
  source_author: string;
  source_handle: string;
  source_time_cst: string;
  metrics: string;
  source_url: string;
  verification_status: string;
  verification_note: string;
  supporting_sources?: SupportingSource[];
  report_date: string;
  status: string;
  outcome?: CardOutcome;
}

export interface Dimension { name: string; max: number }

export interface Policy {
  example?: boolean;
  version?: string;
  goal?: string;
  red_lines?: string[];
  daily_limit?: number;
  rubric?: {
    total?: number;
    dimensions?: Dimension[];
    hard_caps?: string[];
    tiers?: Record<string, string>;
  };
}

export interface Run {
  report_date?: string;
  verified_posts_in_window?: number;
  verified_posts_checked?: number;
  cards?: number;
  priority?: number;
  discussion?: number;
}

export interface FeedbackEntry {
  date?: string;
  card_id: string;
  action: string;
  reason?: string;
}

export interface RadarState {
  example?: boolean;
  window_start_cst?: string;
  window_end_cst?: string;
  runs?: Run[];
  feedback_log?: FeedbackEntry[];
}

export interface RadarData {
  demoEn?: RadarData;
  cards: Card[];
  policy: Policy;
  state: RadarState;
  graph?: { nodes?: any[]; edges?: any[] };
}

declare global {
  interface Window { __RADAR_DATA__?: RadarData | null }
}
