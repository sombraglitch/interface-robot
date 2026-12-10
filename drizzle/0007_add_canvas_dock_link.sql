ALTER TABLE `canvas_state` ADD COLUMN `dock_window_id` integer;
--> statement-breakpoint
UPDATE `canvas_state`
SET `dock_window_id` = (
  SELECT `id` FROM `dock_windows`
  WHERE `dock_windows`.`slots_json` = json_object('html', `canvas_state`.`html`, 'css', `canvas_state`.`css`, 'js', `canvas_state`.`js`)
  ORDER BY `id` DESC
  LIMIT 1
)
WHERE (`html` <> '' OR `css` <> '' OR `js` <> '')
  AND EXISTS (
    SELECT 1 FROM `dock_windows`
    WHERE `dock_windows`.`slots_json` = json_object('html', `canvas_state`.`html`, 'css', `canvas_state`.`css`, 'js', `canvas_state`.`js`)
  );
