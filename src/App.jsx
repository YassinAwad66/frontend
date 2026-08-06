import { useEffect, useRef, useState } from "react";
import ApexCharts from "apexcharts";
import "./style.css";

// --- Baseline stats computed from ai4i2020.csv (10,000 records) ---
// Machine failure column: 339 failures out of 10,000 (96.61% healthy / 3.39% failure)
// Fault-type columns (TWF, HDF, PWF, OSF, RNF) — a record can trigger more than one flag
const DATASET_BASELINE = {
  healthy: 9661,
  failure: 339,
  faults: {
    HDF: 115,
    PWF: 95,
    OSF: 98,
    TWF: 46,
    RNF: 19,
  },
};

// Order used by the bar chart (label -> dataset key)
const FAULT_BARS = [
  { key: "HDF", label: "Heat (HDF)" },
  { key: "PWF", label: "Power (PWF)" },
  { key: "OSF", label: "Overstrain (OSF)" },
  { key: "TWF", label: "Tool Wear (TWF)" },
  { key: "RNF", label: "Random (RNF)" },
];

// Backend returns a single integer code: 0 = healthy, 1-5 = which fault.
// The frontend owns the label + recommendation text for each code.
const FAULT_CODE_MAP = {
  0: { key: null, label: "HEALTHY", recommendation: "Continue regular monitoring." },
  1: {
    key: "TWF",
    label: "Tool Wear Failure",
    recommendation: "Replace or inspect the cutting tool as soon as possible.",
  },
  2: {
    key: "HDF",
    label: "Heat Dissipation Failure",
    recommendation: "Check cooling system and air/process temperature difference.",
  },
  3: {
    key: "PWF",
    label: "Power Failure",
    recommendation: "Inspect power supply; torque/speed combination is out of safe range.",
  },
  4: {
    key: "OSF",
    label: "Overstrain Failure",
    recommendation: "Reduce load — tool wear and torque combination exceeds strain limits.",
  },
  5: {
    key: "RNF",
    label: "Random Failure",
    recommendation: "No clear root cause — schedule a general inspection.",
  },
};

const API_URL = "https://mlbackend-production-9c62.up.railway.app";

export default function PredictiveMaintenance() {
  // --- Form state ---
  const [type, setType] = useState(1);
  const [airTemp, setAirTemp] = useState(298.6);
  const [processTemp, setProcessTemp] = useState(308.7);
  const [speed, setSpeed] = useState(1500);
  const [torque, setTorque] = useState(40.5);
  const [toolWear, setToolWear] = useState(120);

  // --- Prediction result state ---
  const [isFailure, setIsFailure] = useState(false);
  const [faultType, setFaultType] = useState("");
  const [probability, setProbability] = useState(12.35);
  const [recommendation, setRecommendation] = useState("Continue regular monitoring.");
  const [loading, setLoading] = useState(false);

  // --- Live chart counts: dataset baseline + every prediction made this session ---
  const countsRef = useRef({
    healthy: DATASET_BASELINE.healthy,
    failure: DATASET_BASELINE.failure,
    faults: { ...DATASET_BASELINE.faults },
  });

  // --- Chart refs (so we only render once, like the original script.js) ---
  const donutRef = useRef(null);
  const barRef = useRef(null);
  const donutChartInstance = useRef(null);
  const barChartInstance = useRef(null);

  useEffect(() => {
    const { healthy, failure } = countsRef.current;
    const total = healthy + failure;

    const donutOptions = {
      series: [
        Number(((healthy / total) * 100).toFixed(2)),
        Number(((failure / total) * 100).toFixed(2)),
      ],
      chart: { type: "donut", height: 200 },
      labels: ["Healthy", "Failure"],
      colors: ["#10b981", "#ef4444"],
      legend: { position: "bottom", labels: { colors: "#94a3b8" } },
      stroke: { show: false },
      dataLabels: {
        formatter: (val) => `${val.toFixed(1)}%`,
      },
    };
    donutChartInstance.current = new ApexCharts(donutRef.current, donutOptions);
    donutChartInstance.current.render();

    const barOptions = {
      series: [
        {
          name: "Cases",
          data: FAULT_BARS.map((f) => countsRef.current.faults[f.key]),
        },
      ],
      chart: { type: "bar", height: 200, toolbar: { show: false } },
      colors: ["#ef4444", "#f59e0b", "#3b82f6", "#8b5cf6", "#64748b"],
      plotOptions: { bar: { borderRadius: 4, distributed: true } },
      xaxis: {
        categories: FAULT_BARS.map((f) => f.label),
        labels: { style: { colors: "#94a3b8", fontSize: "10px" } },
      },
      legend: { show: false },
    };
    barChartInstance.current = new ApexCharts(barRef.current, barOptions);
    barChartInstance.current.render();

    // Cleanup on unmount
    return () => {
      donutChartInstance.current?.destroy();
      barChartInstance.current?.destroy();
    };
  }, []);

  // Push the latest counts (dataset baseline + session predictions) into the charts
  const refreshCharts = () => {
    const { healthy, failure, faults } = countsRef.current;
    const total = healthy + failure;

    donutChartInstance.current?.updateSeries([
      Number(((healthy / total) * 100).toFixed(2)),
      Number(((failure / total) * 100).toFixed(2)),
    ]);

    barChartInstance.current?.updateSeries([
      { name: "Cases", data: FAULT_BARS.map((f) => faults[f.key]) },
    ]);
  };

  const handlePredict = async () => {
    const payload = {
      type: parseInt(type),
      air_temp: parseFloat(airTemp),
      process_temp: parseFloat(processTemp),
      speed: parseFloat(speed),
      torque: parseFloat(torque),
      tool_wear: parseFloat(toolWear),
    };

    try {
      setLoading(true);

      const response = await fetch(`${API_URL}/predict`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);

      const result = await response.json();

      // New contract: backend sends { prediction: 0-5, probability: 0-100 }
      const code = result.prediction;
      const info = FAULT_CODE_MAP[code] ?? FAULT_CODE_MAP[0];
      const failed = code !== 0;

      setProbability(result.probability);
      setRecommendation(info.recommendation);
      setIsFailure(failed);
      setFaultType(info.label || "");

      // Fold this prediction into the running counts and update the charts
      if (failed) {
        countsRef.current.failure += 1;
        if (countsRef.current.faults[info.key] !== undefined) {
          countsRef.current.faults[info.key] += 1;
        }
      } else {
        countsRef.current.healthy += 1;
      }
      refreshCharts();
    } catch (error) {
      console.error("Connection Error:", error);
      alert(`Failed to connect to the backend server at ${API_URL}.`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Sidebar Navigation */}
      <aside>
        <div className="logo">
          <i className="fa-solid fa-gears"></i>
          <span>Predictive Main.</span>
        </div>
        <nav className="menu">
          <a href="#" className="menu-item active">
            <i className="fa-solid fa-chart-line"></i> Dashboard
          </a>
          <a href="#" className="menu-item">
            <i className="fa-solid fa-triangle-exclamation"></i> Predict Failure
          </a>
          <a href="#" className="menu-item">
            <i className="fa-solid fa-clock-rotate-left"></i> History
          </a>
          <a href="#" className="menu-item">
            <i className="fa-solid fa-sliders"></i> Settings
          </a>
        </nav>
      </aside>

      {/* Main Dashboard Area */}
      <main>
        <div className="header">
          <h2>System Overview</h2>
          <div className="user-profile">
            <i className="fa-solid fa-user-gear"></i> Maintenance Engineer
          </div>
        </div>

        {/* Top Section: Inputs & Dynamic Results */}
        <div className="top-grid">
          {/* 1. Machine Inputs Card */}
          <div className="card">
            <div className="card-header">
              <span className="badge-num">1</span>
              <h3>Machine Parameters</h3>
            </div>
            <div className="form-grid">
              <div className="form-group">
                <label>Product Type</label>
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="0">Low (L)</option>
                  <option value="1">Medium (M)</option>
                  <option value="2">High (H)</option>
                </select>
              </div>
              <div className="form-group">
                <label>Air Temperature [K]</label>
                <input
                  type="number"
                  step="0.1"
                  value={airTemp}
                  onChange={(e) => setAirTemp(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>Process Temp [K]</label>
                <input
                  type="number"
                  step="0.1"
                  value={processTemp}
                  onChange={(e) => setProcessTemp(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>Rotational Speed [rpm]</label>
                <input
                  type="number"
                  value={speed}
                  onChange={(e) => setSpeed(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>Torque [Nm]</label>
                <input
                  type="number"
                  step="0.1"
                  value={torque}
                  onChange={(e) => setTorque(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>Tool Wear [min]</label>
                <input
                  type="number"
                  value={toolWear}
                  onChange={(e) => setToolWear(e.target.value)}
                />
              </div>
              <button className="btn-predict" onClick={handlePredict} disabled={loading}>
                {loading ? (
                  <>
                    <i className="fa-solid fa-spinner fa-spin"></i> Processing...
                  </>
                ) : (
                  <>
                    <i className="fa-solid fa-bolt"></i> Predict
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 2. Prediction Result Card */}
          <div className="card">
            <div className="card-header">
              <span className="badge-num">2</span>
              <h3>Prediction Result</h3>
            </div>
            <div className="status-container">
              <div className="status-box">
                <div
                  className="status-circle"
                  style={{
                    borderColor: isFailure ? "#ef4444" : "#10b981",
                    background: isFailure
                      ? "rgba(239, 68, 68, 0.1)"
                      : "rgba(16, 185, 129, 0.1)",
                    color: isFailure ? "#ef4444" : "#10b981",
                  }}
                >
                  {isFailure ? (
                    <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="4,13 9,18 20,6" />
                    </svg>
                  )}
                </div>
                <div
                  className="status-text"
                  style={{ color: isFailure ? "#ef4444" : "#10b981" }}
                >
                  {isFailure ? "UNHEALTHY" : "HEALTHY"}
                </div>
                <div className="status-subtext" style={{ color: "var(--text-secondary)" }}>
                  {faultType && isFailure ? `Fault Type: ${faultType}` : ""}
                </div>
                <span
                  style={{
                    fontSize: "0.75rem",
                    color: "var(--text-secondary)",
                    marginTop: "6px",
                  }}
                >
                  {isFailure ? "Machine requires attention" : "Machine operating normally"}
                </span>
              </div>
              <div className="metrics-sub">
                <div className="metric-card">
                  <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                    Failure Probability
                  </span>
                  <div
                    className="metric-val"
                    style={{ color: isFailure ? "#ef4444" : "#10b981" }}
                  >
                    {Number(probability).toFixed(2)}%
                  </div>
                </div>
                <div className="metric-card">
                  <span style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                    Recommended Action
                  </span>
                  <div style={{ fontSize: "0.85rem", color: "#fff", marginTop: "6px" }}>
                    {recommendation}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Section: Analytical Charts */}
        <div className="bottom-grid">
          <div className="card">
            <h3>Failure Rate Distribution</h3>
            <div ref={donutRef}></div>
            <span style={{ fontSize: "0.7rem", color: "var(--text-secondary)" }}>
              Based on AI4I 2020 dataset (10,000 records) + predictions made this session
            </span>
          </div>
          <div className="card">
            <h3>Failure Types Breakdown</h3>
            <div ref={barRef}></div>
            <span style={{ fontSize: "0.7rem", color: "var(--text-secondary)" }}>
              Based on AI4I 2020 dataset (10,000 records) + predictions made this session
            </span>
          </div>
        </div>
      </main>
    </>
  );
}
