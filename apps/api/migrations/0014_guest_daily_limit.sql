-- Guests: a daily practice limit replaces the hourly one (D-191). Data only: the old setting's stored
-- value goes (its hourly counters expire with the hourly purge). No learner data is touched.
DELETE FROM `app_settings` WHERE `key` = 'guests.practicesPerHour';
