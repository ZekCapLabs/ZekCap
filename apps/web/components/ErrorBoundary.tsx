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
        <div className="rounded-xl border border-[#a94444]/60 bg-[#4D1212]/45 p-6 space-y-3 text-sm text-[#f5d0cc]">
          <div className="flex items-center gap-2 font-display font-semibold text-[#DCD8B1]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>View Rendering Error</span>
          </div>
          <p className="text-xs font-mono text-[#f5d0cc] break-words">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="rounded-lg bg-[#DCD8B1] hover:bg-[#ebe7c7] px-3 py-1.5 text-xs font-semibold text-[#4D1212]"
          >
            Recover View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
