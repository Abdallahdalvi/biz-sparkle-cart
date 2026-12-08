export type ProductCondition = "sealed" | "new" | "like_new" | "used" | "refurbished";
type DisplayCondition = "new" | "like_new" | "refurbished";

export const PRODUCT_CONDITIONS: { value: DisplayCondition; label: string }[] = [
  { value: "new", label: "Brand new" },
  { value: "like_new", label: "Like new" },
  { value: "refurbished", label: "Refurbished" },
];

export const CONDITION_GRADES = ["A+", "A", "B+", "B", "C+", "C", "D"] as const;

export function productCondition(value: unknown): ProductCondition | undefined {
  if (value === "sealed" || value === "used") return value;
  return PRODUCT_CONDITIONS.find((condition) => condition.value === value)?.value;
}

export function displayProductCondition(value: unknown): DisplayCondition | undefined {
  const condition = productCondition(value);
  if (condition === "sealed") return "new";
  if (condition === "used") return "refurbished";
  return condition;
}

export function productConditionLabel(value: unknown) {
  return PRODUCT_CONDITIONS.find((condition) => condition.value === displayProductCondition(value))
    ?.label;
}

export function merchantProductCondition(
  value: unknown,
): "new" | "used" | "refurbished" | undefined {
  const condition = productCondition(value);
  if (!condition) return undefined;
  if (condition === "sealed" || condition === "new") return "new";
  return condition === "refurbished" ? "refurbished" : "used";
}

export function schemaItemCondition(value: unknown) {
  const condition = merchantProductCondition(value);
  if (!condition) return undefined;
  return `https://schema.org/${condition === "used" ? "Used" : condition === "refurbished" ? "Refurbished" : "New"}Condition`;
}
