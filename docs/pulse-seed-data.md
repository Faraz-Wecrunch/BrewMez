# Pulse Coffee: Seed Data and Settings

This doc holds the real Pulse Coffee Pakistan data used by the seed script (technical spec section 6.9, built in chunk 3). The menu below is the full list supplied by the owner. Prices are in rupees. The seed script multiplies by 100 to store minor units (Rs. 520 becomes 52000).

## Branch settings

- Brand: Pulse Coffee. One branch.
- Currency PKR, timezone Asia/Karachi.
- Tables: 10, labelled T1 to T10.
- Staff accounts: 5. The split between owner, manager, floor, bar and kitchen roles is still to be confirmed with Pulse.
- Maximum order total: Rs. 10,000.
- Tax: 8 percent on card payments and 16 percent on cash payments. This depends on the payment method chosen at payment time, so it is modelled as in spec section 16.12. Whether menu prices already include tax is not yet confirmed.
- Ordering: every order needs staff approval. Customers choose pay at table or pay at counter.
- Sizes: drinks start with one size named Regular at the price below. Pulse also sells a Large. The owner adds Large and its price in the admin once Pulse supplies them. Food items have one size named Standard.

## Import rules

- Stations: Hot Drinks, Iced and Specials, Filter Coffee and Beverages go to the bar. Everything else goes to the kitchen.
- Flavoured Latte appears on both the hot and the specials pages at Rs. 950. Import it once, under Hot Drinks.
- Fix spelling: Picollo becomes Piccolo, Sandwitch becomes Sandwich. Pulse should confirm.
- Milk choices and add-ons from the Extras page are option groups, not items (see the end of this doc).
- Wedges appears under Add Ons on the menu. Import it as a kitchen item in Burgers and Magnetics.
- Chicken Caesar sandwich has a required bread choice: Sourdough or Brioche.
- V60 Hot and V60 Cold are two items with the same price.
- Iced versions are separate items because some prices differ.
- The seed script must be safe to run twice and update by category and item name.

## Menu data

### Hot Drinks (bar)

| Item | Price (Rs.) |
| --- | --- |
| Espresso Doppio | 520 |
| Cortado | 620 |
| Piccolo | 670 |
| Americano | 560 |
| Flat White | 720 |
| Cappuccino | 680 |
| Cafe Latte | 680 |
| Spanish Latte | 850 |
| Pistachio Latte | 1360 |
| Nutty Mocha | 980 |
| Affogato | 750 |
| Hazel Hug | 990 |
| Hot Chocolate | 930 |
| Flavoured Latte (flavour: Caramel, Hazelnut or Vanilla) | 950 |

### Iced and Specials (bar)

The Flavoured Latte listed on this page is the same item as in Hot Drinks, so it is not imported twice.

| Item | Price (Rs.) |
| --- | --- |
| Iced Latte | 680 |
| Iced Spanish Latte | 885 |
| Iced Americano | 565 |
| Iced Cortado | 620 |
| Mango Matcha | 1199 |
| Strawberry Matcha | 1015 |
| Organic Matcha (Iced) | 1090 |
| Vanilla Matcha | 1050 |
| Caramel Crushed | 1050 |
| Lotus Pistachio Latte | 1360 |
| Blended Affogato | 930 |
| Dirty Espresso | 1130 |
| Cloudy Matcha | 1199 |
| Salted Matcha | 1190 |
| Cloud Foam Americano | 950 |
| Caramel Vanilla | 1220 |
| Lotus | 1460 |
| Pulse Crema | 1320 |
| Salted Cream Cloud Matcha | 1150 |
| Pulse Signature Frappe | 1320 |

### Filter Coffee (bar)

| Item | Price (Rs.) |
| --- | --- |
| V60 Hot | 850 |
| V60 Cold | 850 |

### Beverages (bar)

| Item | Price (Rs.) |
| --- | --- |
| Still Water | 180 |
| Sparkling Water | 245 |

### Salads (kitchen)

| Item | Price (Rs.) |
| --- | --- |
| Chicken Caesar Salad | 1450 |
| Corn & Feta Crunch Salad | 1550 |

### Croissants (kitchen)

| Item | Price (Rs.) |
| --- | --- |
| Almond | 950 |
| Butter | 650 |
| Chocolate | 850 |
| Magnum Croissant | 1250 |
| Pistachio | 1000 |

### Desserts (kitchen)

| Item | Price (Rs.) |
| --- | --- |
| Brownie Kunafa | 1720 |
| Chocolate Brownie | 1500 |
| Dark Desire | 1499 |
| French Toast (Mini) | 1350 |
| French Toast (Lotus) | 2250 |
| French Toast (Nutella) | 1980 |
| Tiramisu | 1250 |
| Cheese Cake | 1550 |
| San-Sebastian | 1450 |

### Burgers and Magnetics (kitchen)

| Item | Price (Rs.) |
| --- | --- |
| Dynamite Chicken | 750 |
| Tender Box | 1200 |
| Explosion Burger (Beef) | 975 |
| Korean Burger (Chicken) | 1250 |
| Mozzarella Sticks | 880 |
| Smash Burger (Beef) | 925 |
| Espresso Rub Burger (Beef) | 899 |
| Fire Burger (Chicken) | 970 |
| Peri Peri Fries | 830 |
| Signature Fries | 749 |
| Curly Fries | 600 |
| Seasoning Fries | 449 |
| Chicken Bites With Fries | 950 |
| Wedges | 250 |

### Sandwiches (kitchen)

| Item | Price (Rs.) |
| --- | --- |
| Explosion Sandwich | 1350 |
| Grilled Chicken Sandwich | 1250 |
| Cheesy Chicken Toast | 1250 |
| Beef Cubano | 2000 |
| Chicken Caesar (bread: Sourdough or Brioche) | 1250 |
| Caesar Crosso | 1650 |
| Pulse Melt | 1230 |
| Manhattan Korean | 1499 |

Total sellable items to import: 76.

## Option groups

### Milk (optional, choose up to 1)

| Option | Extra (Rs.) |
| --- | --- |
| Lactose Free Milk | 100 |
| Skimmed Milk | 100 |
| Almond Milk | 500 |
| Hazelnut Milk | 500 |
| Oat Milk | 500 |

Attach to every drink except Espresso Doppio, Americano, Iced Americano, Cloud Foam Americano, V60 Hot, V60 Cold, Still Water and Sparkling Water. The owner can adjust this in the admin.

### Drink add-ons (optional, choose up to 6)

| Option | Extra (Rs.) |
| --- | --- |
| Espresso Shot | 290 |
| Extra Ice Cream | 115 |
| Extra Matcha | 400 |
| Honey | 60 |
| Cheese Foam | 200 |
| Whipped Cream | 200 |

Attach to coffee, matcha and specials drinks. Not to V60, water, or food.

### Flavour (required, choose exactly 1, no extra price)

Caramel, Hazelnut, Vanilla. Attach to Flavoured Latte.

### Bread (required, choose exactly 1, no extra price)

Sourdough, Brioche. Attach to the Chicken Caesar sandwich.

## Confirm with Pulse

- menu prices exclude tax, and whether wallet payments count as card for the 8 percent rate. 
- 5 staff accounts split across roles.

