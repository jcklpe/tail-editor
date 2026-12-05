<?php
$out = [];
$q = get_posts(['post_type' => ['post','case_study'], 'post_status' => 'publish', 'numberposts' => -1]);
foreach ($q as $p) {
  $thumb = get_post_thumbnail_id($p->ID);
  $out[] = [
    'id' => $p->ID, 'type' => $p->post_type, 'slug' => $p->post_name,
    'title' => html_entity_decode(get_the_title($p), ENT_QUOTES), 'date' => $p->post_date_gmt,
    'excerpt' => $p->post_excerpt,
    'featured' => $thumb ? ['url' => wp_get_attachment_url($thumb), 'alt' => get_post_meta($thumb, '_wp_attachment_image_alt', true)] : null,
    'content' => $p->post_content, 'footnotes' => json_decode(get_post_meta($p->ID, 'footnotes', true) ?: '[]', true),
    'blocks' => parse_blocks($p->post_content),
  ];
}
echo json_encode($out, JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);
