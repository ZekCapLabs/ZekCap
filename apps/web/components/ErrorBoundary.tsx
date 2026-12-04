"use client";

import React from "react";
import { AlertTriangle } from "lucide-react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering failure.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-danger-line bg-brand/12 p-6 space-y-3 text-sm text-danger">
          <div className="flex items-center gap-2 font-display font-semibold text-ink">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>View Rendering Error</span>
          </div>
          <p className="text-xs font-mono text-danger break-words">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="rounded-lg bg-brand hover:bg-brand-hover px-3 py-1.5 text-xs font-semibold text-brand-ink"
          >
            Recover View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
