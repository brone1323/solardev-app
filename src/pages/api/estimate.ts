import type { NextApiRequest, NextApiResponse } from "next";

const PRICE_PER_WATT = 3.0;            // $/W – tune per market
const PANEL_WATT = 430;                // module wattage
const AC_TO_DC_RATIO = 0.9;            // AC ≈ 0.9 × DC
const ONTARIO_REBATE_PER_KW_AC = 860;  // Save-on-Energy PV prescriptive
const FEDERAL_ITC_RATE = 0.20;         // 20% refundable credit
const DEFAULT_RATE_PER_KWH = 0.20;     // $/kWh – tweak based on utility
const KWH_PER_KW_YEAR = 1300;          // production factor

type EstimateRequestBody = {
  address?: string;
  systemSizeKw?: number;
  monthlyBill?: number;      // user’s average monthly bill in $
  ratePerKwh?: number;       // optional override, $/kWh
};

export default function handler(req: NextApiRequest, res: NextApiResponse) {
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
      // direct size provided (fallback option)
      sizeKw = systemSizeKw;
    } else if (typeof monthlyBill === "number" && monthlyBill > 0) {
      const rate =
        ratePerKwh && ratePerKwh > 0 ? ratePerKwh : DEFAULT_RATE_PER_KWH;

      // monthly kWh = bill / rate
      const monthlyKwh = monthlyBill / rate;
      const annualKwh = monthlyKwh * 12;

      // DC system size to offset ~100% of usage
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
    const federalItc = Math.max(
      (grossCost - ontarioRebate) * FEDERAL_ITC_RATE,
      0
    );
    const netCost = Math.max(grossCost - ontarioRebate - federalItc, 0);

    // Simple estimate of annual kWh production from the system
    const estimatedAnnualKwh = sizeKw * KWH_PER_KW_YEAR;

    return res.status(200).json({
      address,
      inputs: {
        systemSizeKw: sizeKw,
        monthlyBill: monthlyBill ?? null,
        ratePerKwh: ratePerKwh ?? DEFAULT_RATE_PER_KWH,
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
    console.error(error);
    return res.status(500).json({ error: "Server error" });
  }
}
