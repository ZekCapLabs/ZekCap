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
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/25 p-6 space-y-3 text-sm text-rose-100">
          <div className="flex items-center gap-2 font-semibold text-rose-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>View Rendering Error</span>
          </div>
          <p className="text-xs font-mono text-rose-200/90 break-words">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="rounded-lg bg-rose-600/80 hover:bg-rose-500 px-3 py-1.5 text-xs font-medium text-white"
          >
            Recover View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
