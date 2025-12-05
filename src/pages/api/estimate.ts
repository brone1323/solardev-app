import type { NextApiRequest, NextApiResponse } from "next";

// --- CONFIG CONSTANTS ---

// Your turnkey price per watt DC ($/W)
const PRICE_PER_WATT = 3.0;

// Panel wattage (use whatever you typically install)
const PANEL_WATT = 430;

// AC/DC ratio (AC size ≈ DC size × this)
const AC_TO_DC_RATIO = 0.9;

// Ontario Save On Energy PV prescriptive rebate ($/kW AC)
const ONTARIO_REBATE_PER_KW_AC = 860;

// Federal refundable ITC rate
const FEDERAL_ITC_RATE = 0.20;

// Default energy rate if user doesn't override ($/kWh)
const DEFAULT_RATE_PER_KWH = 0.20;

// Production factor for your region (kWh per kW DC per year)
const KWH_PER_KW_YEAR = 1300;

// --- REQUEST BODY TYPE ---

type EstimateRequestBody = {
  address?: string;
  systemSizeKw?: number;   // optional direct size
  monthlyBill?: number;    // user’s average monthly bill in $
  ratePerKwh?: number;     // optional override, $/kWh
};

// --- API HANDLER ---

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  // CORS headers so WordPress (and others) can call this API
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    // Preflight request for CORS
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST" });
  }

  try {
    const body = req.body as EstimateRequestBody;
    const { address, systemSizeKw, monthlyBill, ratePerKwh } = body;

    if (!address) {
      return res.status(400).json({ error: "Missing address" });
    }

    // --- 1) Determine system size kW (DC) ---

    let sizeKw: number | undefined = undefined;

    if (typeof systemSizeKw === "number" && systemSizeKw > 0) {
      // Direct size given (fallback option)
      sizeKw = systemSizeKw;
    } else if (typeof monthlyBill === "number" && monthlyBill > 0) {
      // Derive size from bill
      const rate =
        typeof ratePerKwh === "number" && ratePerKwh > 0
          ? ratePerKwh
          : DEFAULT_RATE_PER_KWH;

      const monthlyKwh = monthlyBill / rate;
      const annualKwh = monthlyKwh * 12;

      // DC system size (kW) to offset ~100% of usage
      sizeKw = annualKwh / KWH_PER_KW_YEAR;
    }

    if (!sizeKw || sizeKw <= 0) {
      return res.status(400).json({
        error:
          "You must provide either a positive systemSizeKw or a positive monthlyBill.",
      });
    }

    // --- 2) System + pricing calculations ---

    const systemWatts = sizeKw * 1000;
    const panelCount = Math.round(systemWatts / PANEL_WATT);

    const systemKwAc = sizeKw * AC_TO_DC_RATIO;
    const grossCost = systemWatts * PRICE_PER_WATT;

    const ontarioRebate = systemKwAc * ONTARIO_REBATE_PER_KW_AC;

    const federalItcBase = Math.max(grossCost - ontarioRebate, 0);
    const federalItc = federalItcBase * FEDERAL_ITC_RATE;

    const netCost = Math.max(grossCost - ontarioRebate - federalItc, 0);

    const estimatedAnnualKwh = sizeKw * KWH_PER_KW_YEAR;

    // --- 3) Response payload ---

    return res.status(200).json({
      address,
      inputs: {
        systemSizeKw: sizeKw,
        monthlyBill: typeof monthlyBill === "number" ? monthlyBill : null,
        ratePerKwh:
          typeof ratePerKwh === "number" && ratePerKwh > 0
            ? ratePerKwh
            : DEFAULT_RATE_PER_KWH,
        kwhPerKwYear: KWH_PER_KW_YEAR,
        acDcRatio: AC_TO_DC_RATIO,
      },
      outputs: {
        panelCount,
        systemKwDc: sizeKw,
        systemKwAc,
        estimatedAnnualKwh,
        grossCost,
        ontarioRebate,
        federalItc,
        netCost,
      },
    });
  } catch (error) {
    console.error("Estimate API error:", error);
    return res.status(500).json({ error: "Server error" });
  }
}
