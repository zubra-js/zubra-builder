// A window with one WebView2 control, opened at the URL given. scripts/parity.mjs starts it with
// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port> and drives it over CDP.
using Microsoft.Web.WebView2.WinForms;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        var url = args.Length > 0 ? args[0] : "http://localhost:5173/";
        ApplicationConfiguration.Initialize();
        var form = new Form { Text = "Zubra Builder (WebView2)", Width = 1400, Height = 900 };
        var view = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(view);
        form.Load += async (_, _) =>
        {
            await view.EnsureCoreWebView2Async();
            view.CoreWebView2.Navigate(url);
        };
        Application.Run(form);
    }
}
