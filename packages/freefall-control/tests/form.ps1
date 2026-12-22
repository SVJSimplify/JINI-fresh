# A small window with the usual controls, for the test. Writes nothing, touches nothing.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Jini Test Form'; Width = 460; Height = 560; StartPosition = 'Manual'; Left = 40; Top = 40 }
function Add($type, $name, $top, $props) { $c = New-Object "Windows.Forms.$type"; $c.AccessibleName = $name; $c.Left = 20; $c.Top = $top; $c.Width = 380; foreach ($k in $props.Keys) { $c.$k = $props[$k] }; $f.Controls.Add($c); $c }
$label = Add Label 'Status' 12 @{ Text = 'Count is 0' }; $label.AccessibleName = $null
$script:n = 0
$b = Add Button $null 40 @{ Text = 'Add one' }; $b.Add_Click({ $script:n++; $label.Text = "Count is $script:n" })
$slow = Add Button $null 74 @{ Text = 'Ask me' }; $slow.Add_Click({ $r = [Windows.Forms.MessageBox]::Show('Are you sure about this?', 'Jini Question', 'YesNo'); $label.Text = "Answer was $r" })
$check = Add CheckBox $null 108 @{ Text = 'Shuffle' }
$name = Add TextBox 'Full name' 140 @{ Text = 'old value' }
$pass = Add TextBox 'Secret code' 172 @{ Text = 'hunter2-visible'; UseSystemPasswordChar = $true }
$notes = Add TextBox 'Notes' 204 @{ Text = 'first line'; Multiline = $true; Height = 70 }
$list = Add ListBox 'Songs' 284 @{ Height = 110 }; 1..80 | % { [void]$list.Items.Add("Song number $_") }
$off = Add Button $null 402 @{ Text = 'Not now'; Enabled = $false }
$combo = Add ComboBox 'Quality' 436 @{ DropDownStyle = 'DropDownList' }; 'Low', 'High' | % { [void]$combo.Items.Add($_) }; $combo.SelectedIndex = 0
[void]$f.ShowDialog()
