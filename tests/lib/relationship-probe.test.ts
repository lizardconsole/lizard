import { describe, it, expect } from "vitest";
import { matchRatio, mongoProbePipeline, readSample } from "@/lib/ai/relationship-probe";

const target = {
  fromSchema: "shop",
  fromTable: "orders",
  toSchema: "shop",
  toTable: "customers",
  pairs: [{ from: "customerId", to: "_id" }],
};

describe("mongoProbePipeline", () => {
  it("samples documents that carry the field and looks them up in the target", () => {
    const pipeline = mongoProbePipeline(target, 500);
    expect(pipeline).toEqual([
      { $match: { customerId: { $exists: true, $ne: null } } },
      { $limit: 500 },
      { $project: { customerId: 1 } },
      { $lookup: { from: "customers", localField: "customerId", foreignField: "_id", as: "matches" } },
      {
        $group: {
          _id: null,
          sampled: { $sum: 1 },
          matched: { $sum: { $cond: [{ $gt: [{ $size: "$matches" }, 0] }, 1, 0] } },
        },
      },
    ]);
  });

  it("turns array paths into dotted paths", () => {
    const pipeline = mongoProbePipeline({ ...target, pairs: [{ from: "items[].productId", to: "_id" }] }, 10);
    expect(pipeline?.[3]).toEqual({ $lookup: { from: "customers", localField: "items.productId", foreignField: "_id", as: "matches" } });
  });

  it("can't probe a dynamic map key", () => {
    expect(mongoProbePipeline({ ...target, pairs: [{ from: "attrs.<key>", to: "_id" }] }, 10)).toBeNull();
  });

  it("matches every pair of a composite key", () => {
    const pipeline = mongoProbePipeline(
      {
        ...target,
        pairs: [
          { from: "tenant", to: "tenant" },
          { from: "customerCode", to: "code" },
        ],
      },
      10,
    );
    expect(pipeline?.[3]).toEqual({
      $lookup: {
        from: "customers",
        let: { c0: "$tenant", c1: "$customerCode" },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ["$tenant", "$$c0"] }, { $eq: ["$code", "$$c1"] }] } } },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: "matches",
      },
    });
  });
});

describe("readSample", () => {
  it("reads counts and treats an empty result as nothing sampled", () => {
    expect(readSample({ sampled: 10, matched: 9 })).toEqual({ sampled: 10, matched: 9 });
    expect(matchRatio(readSample(undefined))).toBe(0);
  });
});
