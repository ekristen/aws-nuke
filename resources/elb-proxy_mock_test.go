package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/elbproxy"
	elbproxytypes "github.com/aws/aws-sdk-go-v2/service/elbproxy/types"

	"github.com/ekristen/libnuke/pkg/registry"
	libsettings "github.com/ekristen/libnuke/pkg/settings"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_elbproxy"
)

const (
	testELBProxyARN1 = "arn:aws:elasticloadbalancing:us-east-1:012345678901:proxy/proxy-1:0123456789abcdef"
	testELBProxyARN2 = "arn:aws:elasticloadbalancing:us-east-1:012345678901:proxy/proxy-2:fedcba9876543210"
)

func elbProxySettings(disable bool) *libsettings.Setting {
	s := &libsettings.Setting{}
	s.Set("DisableDeletionProtection", disable)
	return s
}

func elbProxySummary(name, arn string, status elbproxytypes.ProxyStatusCode) elbproxytypes.ProxySummary {
	return elbproxytypes.ProxySummary{
		Arn:    ptr.String(arn),
		Name:   ptr.String(name),
		Status: &elbproxytypes.ProxyStatus{Code: status},
		Type:   elbproxytypes.ProxyTypeEnvoy,
	}
}

func elbProxyAttributes(protection string) *elbproxy.GetProxyAttributesOutput {
	return &elbproxy.GetProxyAttributesOutput{
		Attributes: []elbproxytypes.AttributeDetails{
			{Key: ptr.String("envoy.log_level"), Value: ptr.String("warn")},
			{Key: ptr.String("deletion_protection.enabled"), Value: ptr.String(protection)},
		},
	}
}

func Test_Mock_ELBProxy_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	mockSvc := mock_elbproxy.NewMockELBProxyAPI(ctrl)

	createdAt := time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)
	proxy1 := elbProxySummary("proxy-1", testELBProxyARN1, elbproxytypes.ProxyStatusCodeActive)
	proxy1.CreatedAt = &createdAt
	proxy1.DnsName = ptr.String("proxy-1.example.com")
	proxy1.VpcId = ptr.String("vpc-1")

	mockSvc.EXPECT().
		ListProxies(gomock.Any(), gomock.Eq(&elbproxy.ListProxiesInput{MaxResults: ptr.Int32(100)}), gomock.Any()).
		Return(&elbproxy.ListProxiesOutput{
			Items:     []elbproxytypes.ProxySummary{proxy1},
			NextToken: ptr.String("next"),
		}, nil)
	mockSvc.EXPECT().
		ListProxies(gomock.Any(), gomock.Eq(&elbproxy.ListProxiesInput{
			MaxResults: ptr.Int32(100),
			NextToken:  ptr.String("next"),
		}), gomock.Any()).
		Return(&elbproxy.ListProxiesOutput{
			Items: []elbproxytypes.ProxySummary{
				elbProxySummary("proxy-2", testELBProxyARN2, elbproxytypes.ProxyStatusCodeCreateFailed),
			},
		}, nil)

	mockSvc.EXPECT().
		GetProxyAttributes(gomock.Any(), gomock.Eq(&elbproxy.GetProxyAttributesInput{
			ProxyIdentifier: ptr.String(testELBProxyARN1),
		})).
		Return(elbProxyAttributes("true"), nil)
	mockSvc.EXPECT().
		GetProxyAttributes(gomock.Any(), gomock.Eq(&elbproxy.GetProxyAttributesInput{
			ProxyIdentifier: ptr.String(testELBProxyARN2),
		})).
		Return(elbProxyAttributes("false"), nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Eq(&elbproxy.ListTagsForResourceInput{
			ResourceArn: ptr.String(testELBProxyARN1),
		})).
		Return(&elbproxy.ListTagsForResourceOutput{Tags: map[string]string{"Environment": "test"}}, nil)
	mockSvc.EXPECT().
		ListTagsForResource(gomock.Any(), gomock.Eq(&elbproxy.ListTagsForResourceInput{
			ResourceArn: ptr.String(testELBProxyARN2),
		})).
		Return(&elbproxy.ListTagsForResourceOutput{}, nil)

	lister := ELBProxyLister{svc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.NoError(err)
	if !a.Len(resources, 2) {
		return
	}

	p1 := resources[0].(*ELBProxy)
	a.Equal("proxy-1", p1.String())

	props := p1.Properties()
	a.Equal(testELBProxyARN1, props.Get("ARN"))
	a.Equal("proxy-1", props.Get("Name"))
	a.Equal("envoy", props.Get("Type"))
	a.Equal("active", props.Get("Status"))
	a.Equal("vpc-1", props.Get("VPCID"))
	a.Equal("proxy-1.example.com", props.Get("DNSName"))
	a.Equal(createdAt.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal("true", props.Get("DeletionProtection"))
	a.Equal("test", props.Get("tag:Environment"))

	p2 := resources[1].(*ELBProxy)
	a.Equal("proxy-2", p2.String())
	a.Equal("create-failed", p2.Properties().Get("Status"))
	a.Equal("false", p2.Properties().Get("DeletionProtection"))
}

func Test_Mock_ELBProxy_List_Empty(t *testing.T) {
	a := assert.New(t)
	mockSvc := mock_elbproxy.NewMockELBProxyAPI(gomock.NewController(t))

	mockSvc.EXPECT().ListProxies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&elbproxy.ListProxiesOutput{}, nil)

	lister := ELBProxyLister{svc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.NoError(err)
	a.Empty(resources)
}

// A proxy that is being deleted must stay in the listing, otherwise libnuke considers it gone and
// starts on the network interfaces that the proxy still holds.
func Test_Mock_ELBProxy_List_DeleteInProgress(t *testing.T) {
	a := assert.New(t)
	mockSvc := mock_elbproxy.NewMockELBProxyAPI(gomock.NewController(t))

	mockSvc.EXPECT().ListProxies(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(&elbproxy.ListProxiesOutput{Items: []elbproxytypes.ProxySummary{
			elbProxySummary("proxy-1", testELBProxyARN1, elbproxytypes.ProxyStatusCodeDeleteInProgress),
		}}, nil)
	mockSvc.EXPECT().GetProxyAttributes(gomock.Any(), gomock.Any()).Times(0)
	mockSvc.EXPECT().ListTagsForResource(gomock.Any(), gomock.Any()).
		Return(&elbproxy.ListTagsForResourceOutput{Tags: map[string]string{"keep": "true"}}, nil)

	lister := ELBProxyLister{svc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.NoError(err)
	if a.Len(resources, 1) {
		a.Equal("true", resources[0].(*ELBProxy).Properties().Get("tag:keep"))
		a.NoError(resources[0].(*ELBProxy).Filter())
	}
}

func Test_Mock_ELBProxy_List_DetailErrors(t *testing.T) {
	notFound := &elbproxytypes.ResourceNotFoundException{Message: ptr.String("gone")}
	other := errors.New("lookup failed")

	cases := map[string]struct {
		attrErr error
		tagErr  error
		wantErr error
	}{
		"attributes not found": {attrErr: notFound},
		"tags not found":       {tagErr: notFound},
		"attributes error":     {attrErr: other, wantErr: other},
		"tags error":           {tagErr: other, wantErr: other},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			mockSvc := mock_elbproxy.NewMockELBProxyAPI(gomock.NewController(t))

			mockSvc.EXPECT().ListProxies(gomock.Any(), gomock.Any(), gomock.Any()).
				Return(&elbproxy.ListProxiesOutput{Items: []elbproxytypes.ProxySummary{
					elbProxySummary("proxy-1", testELBProxyARN1, elbproxytypes.ProxyStatusCodeActive),
					elbProxySummary("proxy-2", testELBProxyARN2, elbproxytypes.ProxyStatusCodeActive),
				}}, nil)

			// Only the first proxy fails, the second must survive a not found on the first.
			mockSvc.EXPECT().GetProxyAttributes(gomock.Any(), gomock.Any()).
				DoAndReturn(func(_ context.Context, in *elbproxy.GetProxyAttributesInput,
					_ ...func(*elbproxy.Options)) (*elbproxy.GetProxyAttributesOutput, error) {
					if *in.ProxyIdentifier == testELBProxyARN1 && tc.attrErr != nil {
						return nil, tc.attrErr
					}
					return elbProxyAttributes("false"), nil
				}).AnyTimes()
			mockSvc.EXPECT().ListTagsForResource(gomock.Any(), gomock.Any()).
				DoAndReturn(func(_ context.Context, in *elbproxy.ListTagsForResourceInput,
					_ ...func(*elbproxy.Options)) (*elbproxy.ListTagsForResourceOutput, error) {
					if *in.ResourceArn == testELBProxyARN1 && tc.tagErr != nil {
						return nil, tc.tagErr
					}
					return &elbproxy.ListTagsForResourceOutput{}, nil
				}).AnyTimes()

			lister := ELBProxyLister{svc: mockSvc}
			resources, err := lister.List(context.TODO(), testListerOpts)
			if tc.wantErr != nil {
				a.ErrorIs(err, tc.wantErr)
				a.Nil(resources)
				return
			}

			a.NoError(err)
			if a.Len(resources, 1) {
				a.Equal("proxy-2", resources[0].(*ELBProxy).String())
			}
		})
	}
}

func Test_Mock_ELBProxy_List_Error(t *testing.T) {
	a := assert.New(t)
	mockSvc := mock_elbproxy.NewMockELBProxyAPI(gomock.NewController(t))
	listErr := errors.New("list failed")

	mockSvc.EXPECT().ListProxies(gomock.Any(), gomock.Any(), gomock.Any()).Return(nil, listErr)

	lister := ELBProxyLister{svc: mockSvc}
	resources, err := lister.List(context.TODO(), testListerOpts)
	a.ErrorIs(err, listErr)
	a.Nil(resources)
}

func Test_Mock_ELBProxy_Remove(t *testing.T) {
	updateErr := errors.New("update failed")
	protectedErr := &elbproxytypes.OperationNotPermittedException{Message: ptr.String("deletion protection is enabled")}

	cases := map[string]struct {
		status     elbproxytypes.ProxyStatusCode
		protected  bool
		settings   *libsettings.Setting
		wantUpdate bool
		updateErr  error
		wantDelete bool
		deleteErr  error
		wantErr    error
	}{
		"unprotected": {
			status: elbproxytypes.ProxyStatusCodeActive, wantDelete: true,
		},
		"unprotected with setting": {
			status: elbproxytypes.ProxyStatusCodeActive, settings: elbProxySettings(true), wantDelete: true,
		},
		"protected with setting": {
			status: elbproxytypes.ProxyStatusCodeActive, protected: true, settings: elbProxySettings(true),
			wantUpdate: true, wantDelete: true,
		},
		"protected with setting off": {
			status: elbproxytypes.ProxyStatusCodeActive, protected: true, settings: elbProxySettings(false),
			wantDelete: true, deleteErr: protectedErr, wantErr: protectedErr,
		},
		"protected with nil settings": {
			status: elbproxytypes.ProxyStatusCodeActive, protected: true,
			wantDelete: true, deleteErr: protectedErr, wantErr: protectedErr,
		},
		"update protection fails": {
			status: elbproxytypes.ProxyStatusCodeActive, protected: true, settings: elbProxySettings(true),
			wantUpdate: true, updateErr: updateErr, wantErr: updateErr,
		},
		"already deleting": {
			status: elbproxytypes.ProxyStatusCodeDeleteInProgress,
		},
	}

	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			a := assert.New(t)
			mockSvc := mock_elbproxy.NewMockELBProxyAPI(gomock.NewController(t))

			var calls []any
			if tc.wantUpdate {
				calls = append(calls, mockSvc.EXPECT().
					UpdateProxyAttributes(gomock.Any(), gomock.Eq(&elbproxy.UpdateProxyAttributesInput{
						ProxyIdentifier: ptr.String(testELBProxyARN1),
						Attributes: []elbproxytypes.Attribute{
							{Key: ptr.String("deletion_protection.enabled"), Value: ptr.String("false")},
						},
					})).
					Return(&elbproxy.UpdateProxyAttributesOutput{}, tc.updateErr))
			}
			if tc.wantDelete {
				calls = append(calls, mockSvc.EXPECT().
					DeleteProxy(gomock.Any(), gomock.Eq(&elbproxy.DeleteProxyInput{
						ProxyIdentifier: ptr.String(testELBProxyARN1),
					})).
					Return(&elbproxy.DeleteProxyOutput{}, tc.deleteErr))
			}
			gomock.InOrder(calls...)

			r := &ELBProxy{
				svc:                mockSvc,
				ARN:                ptr.String(testELBProxyARN1),
				Name:               ptr.String("proxy-1"),
				Status:             ptr.String(string(tc.status)),
				DeletionProtection: ptr.Bool(tc.protected),
			}
			r.Settings(tc.settings)

			a.Equal(tc.wantErr, r.Remove(context.TODO()))
		})
	}
}

func Test_Mock_ELBProxy_Filter(t *testing.T) {
	for _, status := range elbproxytypes.ProxyStatusCode("").Values() {
		t.Run(string(status), func(t *testing.T) {
			r := &ELBProxy{Status: ptr.String(string(status))}
			if status == elbproxytypes.ProxyStatusCodeDeleted {
				assert.Error(t, r.Filter())
			} else {
				assert.NoError(t, r.Filter())
			}
		})
	}
}

// The proxy owns its network interfaces and addresses; they can only be released by deleting it.
func Test_ELBProxy_Dependents(t *testing.T) {
	for _, name := range []string{EC2NetworkInterfaceResource, EC2AddressResource, EC2SecurityGroupResource} {
		assert.Contains(t, registry.GetRegistration(name).DependsOn, ELBProxyResource, name)
	}
}
