import { add, clamp } from "@sample/lib";

export function main(): void {
  const total = add(1, 2);
  console.log(clamp(total, 0, 10));
}
