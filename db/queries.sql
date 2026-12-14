-- 1. Active inventory, including each size. The catalog view joins four tables.
SELECT title, category, sku, round(price_cents / 100.0, 2) AS dollars, stock
FROM catalog
ORDER BY title, short_in;

-- 2. Order history. Each order appears once, even when it contains several prints.
SELECT t.order_id, c.full_name, t.status, t.units,
       round(t.total_cents / 100.0, 2) AS order_dollars
FROM order_totals t JOIN customers c USING (customer_id)
ORDER BY t.order_id DESC;

-- 3. Demo sales by artwork. The LEFT JOIN retains prints with no sales.
WITH sales AS (
    SELECT i.sku, sum(i.quantity) AS units,
           sum(i.quantity * i.unit_price_cents) AS cents
    FROM order_items i JOIN orders o USING (order_id)
    WHERE o.status = 'demo'
    GROUP BY i.sku
)
SELECT p.title, coalesce(sum(s.units), 0) AS sold,
       round(coalesce(sum(s.cents), 0) / 100.0, 2) AS demo_dollars
FROM products p
JOIN product_variants v USING (product_code)
LEFT JOIN sales s USING (sku)
GROUP BY p.product_code
ORDER BY sold DESC, p.title;

-- 4. Which orders contain more than one distinct print size or artwork?
SELECT order_id, count(*) AS distinct_skus
FROM order_items GROUP BY order_id HAVING count(*) > 1
ORDER BY order_id;

-- 5. Which variants have never appeared in an order?
SELECT sku, stock FROM product_variants v
WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.sku = v.sku)
ORDER BY sku;

-- 6. Reversible CRUD exercise. Run this whole block in one connection.
BEGIN;
INSERT INTO categories (name) VALUES ('Class exercise ' || txid_current()) RETURNING *;
SELECT * FROM categories WHERE name = 'Class exercise ' || txid_current();
UPDATE categories SET name = 'Edited ' || txid_current()
WHERE name = 'Class exercise ' || txid_current() RETURNING *;
DELETE FROM categories WHERE name = 'Edited ' || txid_current() RETURNING *;
ROLLBACK;
