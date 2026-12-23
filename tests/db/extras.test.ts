import { expect, it } from "vitest";
import { updateProfile } from "@/services/auth";
import { setCartItem, viewCart } from "@/services/cart";
import { addToGroup, createGroup, groupView } from "@/services/group";
import { usualOrder } from "@/services/memory";
import { placeOrder, previewOrder } from "@/services/orders";
import { clock, findDish, newUser } from "./helpers";

it("remembers the usual order and re-checks it against today's profile", async () => {
  const { user } = await newUser();
  expect(await usualOrder(user)).toBeNull();
  const chicken = await findDish({ restaurantId: "R001", vegType: "nonveg" });
  for (const id of [chicken.id, chicken.id, "D0001"]) {
    await setCartItem(user, { dishId: id, quantity: 1 });
    await placeOrder(user, (await previewOrder(user)).confirmation_id);
    clock.forward(60);
  }
  expect(await usualOrder(user)).toMatchObject({ count: 2, items: [{ dishId: chicken.id, quantity: 1 }] });
  expect(await usualOrder(await updateProfile(user, { diet: "veg" }))).toBeNull();
});

it("lets friends add dishes that suit the host, voids the host's preview, and closes after ordering", async () => {
  const { user: host } = await newUser({ diet: "veg", allergens: ["peanut"] });
  await expect(createGroup(host)).rejects.toMatchObject({ code: "CART_EMPTY" });
  await setCartItem(host, { dishId: "D0001", quantity: 1 });
  const token = (await createGroup(host)).path.split("/").at(-1)!;
  const preview = await previewOrder(host);
  const view = await groupView(token);
  expect(JSON.stringify(view)).not.toContain(host.address);
  await expect(addToGroup(token, "Asha", "D0002", 1)).rejects.toMatchObject({ code: "DIET_BLOCKED" });
  const pick = view.dishes.find((d) => d.dish_id !== "D0001")!;
  await addToGroup(token, "Asha", pick.dish_id, 2);
  expect((await viewCart(host)).items.at(-1)).toMatchObject({ dish_id: pick.dish_id, quantity: 2, added_by: "Asha" });
  await expect(placeOrder(host, preview.confirmation_id)).rejects.toMatchObject({ code: "CART_CHANGED" });
  await placeOrder(host, (await previewOrder(host)).confirmation_id);
  await expect(groupView(token)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(groupView("grp_fake")).rejects.toMatchObject({ code: "NOT_FOUND" });
});
