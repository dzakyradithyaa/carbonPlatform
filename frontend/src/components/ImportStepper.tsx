import { Check } from "lucide-react";
import { DARK_GREEN } from "./Navbar";

export type StepState = "done" | "active" | "pending";

export default function ImportStepper({
  labels,
  states,
}: {
  labels: string[];
  states: StepState[];
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "flex",
        alignItems: "flex-start",
        padding: "4px 2px 2px",
      }}
    >
      <style>{`@keyframes import-step-spin{to{transform:rotate(360deg)}}`}</style>
      {labels.map((label, i) => {
        const state = states[i] ?? "pending";
        return (
          <div
            key={label}
            style={{
              flex: 1,
              minWidth: 0,
              position: "relative",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 5,
            }}
          >
            {i > 0 && (
              <span
                aria-hidden="true"
                style={{
                  position: "absolute",
                  top: 10,
                  left: "-50%",
                  width: "100%",
                  height: 2,
                  background: states[i - 1] === "done" ? DARK_GREEN : "#dfe3e7",
                }}
              />
            )}

            <span
              aria-hidden="true"
              style={{
                position: "relative",
                zIndex: 1,
                width: 22,
                height: 22,
                boxSizing: "border-box",
                display: "grid",
                placeItems: "center",
                borderRadius: "50%",
                background: state === "done" ? DARK_GREEN : "#ffffff",
                border: `2px solid ${
                  state === "pending" ? "#dfe3e7" : DARK_GREEN
                }`,
                color: "#ffffff",
              }}
            >
              {state === "done" && <Check size={12} strokeWidth={3} />}
              {state === "active" && (
                <span
                  style={{
                    width: 12,
                    height: 12,
                    boxSizing: "border-box",
                    borderRadius: "50%",
                    border: `2px solid ${DARK_GREEN}`,
                    borderTopColor: "transparent",
                    animation: "import-step-spin 0.8s linear infinite",
                  }}
                />
              )}
            </span>

            <span
              style={{
                fontSize: 11,
                fontWeight: state === "pending" ? 500 : 700,
                color: state === "pending" ? "#8a939b" : "#191919",
                textAlign: "center",
                lineHeight: 1.25,
              }}
            >
              {label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
